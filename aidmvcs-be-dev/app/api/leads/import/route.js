import { NextResponse } from "next/server";
import dbConnect from "@lib/mongodb";

import User from '@models/User';
import EmailAccount from '@models/EmailAccount';
import { sendSubscriptionExpiryNotification } from '@lib/emailservice';
import { isPackageExpiryValid } from '@lib/isPackageExpiryValid';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { Readable } from 'stream';
import csv from 'csv-parser';
import { requireDealerAccess } from '@lib/apiGuard';
import mongoose from 'mongoose';
import Lead from '@models/Lead';
import { staffFor } from '@lib/leadAssignment';
import { nextOpening } from '@lib/aiHold';
import { formatPhone, headerKey, parseImportRows } from '@lib/leadImport';

export async function POST(request) {
    try {
        await dbConnect();
        
        const formData = await request.formData();
        const file = formData.get('file');
        const dealerId = formData.get('dealer_id');

        if (!file) {
            return NextResponse.json(
                { error: "No file uploaded" },
                { status: 400 }
            );
        }

        if (!dealerId) {
            return NextResponse.json(
                { error: "Dealer ID is required" },
                { status: 400 }
            );
        }
        const guard = await requireDealerAccess(request, String(dealerId));
        if (guard.response) return guard.response;

        const redis = new Redis({
            host: process.env.REDIS_HOST || 'localhost',
            port: process.env.REDIS_PORT || 6379,
            db: Number(process.env.REDIS_DB || 0),
            password: process.env.REDIS_PASSWORD || undefined,
            maxRetriesPerRequest: null,
        });

        const leadQueue = new Queue('leadProcessingQueue', { connection: redis });

        const dealer = await User.findById(dealerId);
        if (!dealer) {
            return NextResponse.json(
                { error: "Dealer not found" },
                { status: 404 }
            );
        }

        const dealerEmailAccount = await EmailAccount.findOne({ dealer_id: dealer._id });

        let subscriptionValid = false;
        if (dealer.vendor_id) {
            const agency = await User.findById(dealer.vendor_id);
            subscriptionValid = Boolean(agency && isPackageExpiryValid(agency.package_expiry));
        } else {
            subscriptionValid = isPackageExpiryValid(dealer.package_expiry);
        }

        if (!subscriptionValid) {
            await sendSubscriptionExpiryNotification({
                account: dealer.vendor_id ? await User.findById(dealer.vendor_id) : dealer,
                dealer: dealer.vendor_id ? dealer : null
            });
            return NextResponse.json(
                { error: "Dealer subscription is expired or invalid" },
                { status: 402 }
            );
        }

        const buffer = Buffer.from(await file.arrayBuffer());
        const rows = await new Promise((resolve, reject) => {
            const out = [];
            Readable.from(buffer).pipe(csv({ mapHeaders: ({ header }) => headerKey(header) }))
                .on('data', (row) => out.push(row)).on('end', () => resolve(out)).on('error', reject);
        });
        const parsed = parseImportRows(rows);
        if (!parsed.length) return NextResponse.json({ error: "The file has no leads in it" }, { status: 400 });

        const assign = String(formData.get('assign') || '').trim();
        const staff = await staffFor(String(dealer._id));
        let owners = [];
        if (assign === 'rr_bdc') {
            owners = staff.filter((p) => p.job_role === 'bdc_agent' && !p.disabled);
            if (!owners.length) owners = staff.filter((p) => p.job_role === 'sales_manager' && !p.disabled);
            owners.sort((a, b) => a.name.localeCompare(b.name));
            if (!owners.length) return NextResponse.json({ error: "There is no BDC Agent or Sales Manager to share the leads between" }, { status: 400 });
        } else if (assign) {
            const one = staff.find((p) => p._id === assign);
            if (!one) return NextResponse.json({ error: "That employee was not found" }, { status: 400 });
            owners = [one];
        }

        const importer = guard.user || null;
        const byName = importer?.name || importer?.email || null;
        const holdUntil = String(formData.get('suppress_ai') || '') === '1' ? nextOpening(dealer) : null;
        const importId = new mongoose.Types.ObjectId().toString();
        const now = Date.now();
        const jobs = parsed.map((row, i) => {
            const owner = owners.length ? owners[i % owners.length] : null;
            const phone = formatPhone(row.phone);
            const email = row.email || null;
            const followupPref = phone ? 'sms' : 'email';
            const original = row.lead_date && row.lead_date.getTime() < now && now - row.lead_date.getTime() < 365 * 86400e3 ? row.lead_date : null;
            const leadData = {
                name: row.name, first_name: row.first_name || undefined, last_name: row.last_name || undefined,
                email, phone, followup_preference: followupPref,
                vehicle_make: row.vehicle_make || undefined, vehicle_model: row.vehicle_model || undefined, vehicle_year: row.vehicle_year || undefined,
                ...(row.condition ? { condition: row.condition } : {}),
                vin: row.vin || undefined, comments: row.comments || undefined,
                dealer_id: dealerId, source: 'csv_import',
                ...(row.lead_source ? { lead_source: row.lead_source.slice(0, 60) } : {}),
                ...(row.sub_source ? { sub_source: row.sub_source.slice(0, 80) } : {}),
                status: 'New', added_manually: true, import_id: importId, _id: new mongoose.Types.ObjectId().toString(),
                ...(owner ? { assigned_to: owner._id, bdc_agent: owner._id } : {}),
                ...(holdUntil ? { ai_hold_until: holdUntil, ai_hold_kind: 'new', ai_hold_by_name: byName } : {}),
                ...(original ? { createdAt: original } : {}),
            };
            const sender = followupPref === 'sms' ? dealer.dealer_account_information?.sms_conversion_phone : dealerEmailAccount?.email_address;
            const jobData = { currentSMS: { message_id: null, parent_conversation: null, sender, recipient: phone || email, name: row.name,
                email, phone, subject: null, date: new Date(), mail_content: row.comments || '', vehicle_make: row.vehicle_make,
                vehicle_model: row.vehicle_model, vehicle_year: row.vehicle_year, vin: row.vin, followup_preference: followupPref,
                dealer_id: dealerId, communication_type: followupPref, original_created_at: original ? original.toISOString() : null } };
            const note = row.old_salesperson ? { text: `Old CRM salesperson: ${row.old_salesperson}`, by: byName, by_id: importer?._id ? String(importer._id) : null } : null;
            return { name: 'processLead', data: { leadData, action: 'create', dealer, jobData, customerChoice: 'new', note },
                opts: { attempts: 3, backoff: { type: 'exponential', delay: 5000 } } };
        });
        for (let k = 0; k < jobs.length; k += 200) await leadQueue.addBulk(jobs.slice(k, k + 200));
        await redis.quit().catch(() => {});

        const shares = owners.map((o) => ({ name: o.name, count: jobs.filter((j) => String(j.data.leadData.assigned_to) === o._id).length }));
        return NextResponse.json({ message: "Import started", import_id: importId, total: jobs.length,
            no_contact: jobs.filter((j) => !j.data.leadData.phone && !j.data.leadData.email).length, shares,
            ai_hold_until: holdUntil }, { status: 202 });

    } catch (error) {
        console.error('Error importing leads:', error);
        return NextResponse.json(
            { error: error.message || "Failed to process CSV file" },
            { status: 500 }
        );
    }
}

export async function GET(request) {
    await dbConnect();
    const url = new URL(request.url);
    const dealerId = url.searchParams.get('dealer_id');
    const importId = url.searchParams.get('import_id');
    if (!dealerId || !importId) return NextResponse.json({ error: 'dealer_id and import_id are required' }, { status: 400 });
    const guard = await requireDealerAccess(request, String(dealerId));
    if (guard.response) return guard.response;
    const done = await Lead.countDocuments({ dealer_id: dealerId, import_id: importId });
    return NextResponse.json({ done });
}
