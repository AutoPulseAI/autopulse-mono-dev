import mongoose from 'mongoose';
import Customer from '../models/Customer.js';
import Lead from '../models/Lead.js';
import { customerFamily } from './customerFamily.js';

const primary = (list) => (list || []).find((x) => x?.is_primary && !x?.is_deleted)?.value || (list || []).find((x) => !x?.is_deleted)?.value || null;

export async function syncLeadsFromCustomer(customerId) {
  try {
    if (!mongoose.isValidObjectId(String(customerId))) return 0;
    const customer = await Customer.findById(customerId).select('dealer_id name first_name last_name phones emails merged_into').lean();
    if (!customer || customer.merged_into) return 0;
    const family = await customerFamily(customer._id, String(customer.dealer_id));
    const set = {};
    if (customer.name) set.name = customer.name;
    if (customer.first_name) set.first_name = customer.first_name;
    if (customer.last_name) set.last_name = customer.last_name;
    const phone = primary(customer.phones);
    const email = primary(customer.emails);
    if (phone) set.phone = phone;
    if (email) set.email = email;
    if (!Object.keys(set).length) return 0;
    const res = await Lead.updateMany({ customer_id: { $in: family }, merged_into: { $in: [null] },
      $or: Object.entries(set).map(([k, v]) => ({ [k]: { $ne: v } })) }, { $set: set });
    return res.modifiedCount;
  } catch (error) {
    console.error('[customer-sync] failed', String(customerId), error?.message);
    return 0;
  }
}
