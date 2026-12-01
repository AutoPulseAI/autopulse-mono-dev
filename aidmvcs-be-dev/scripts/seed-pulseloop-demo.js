// Local only: the customer in Betsy's PulseLoop360 mock-up (29 Nov 2026), Liam Anderson, in the local demo dealership
// (seed-local-crm.js), so the new profile can be shown with the same data as the picture. Refuses any non-local
// database. Re-running replaces this one customer and the records tagged pulseloop_demo.
//   node scripts/seed-pulseloop-demo.js      (MONGODB_URI defaults to the crm-local database)
import mongoose from 'mongoose';

const URI = process.env.CRM_LOCAL_MONGODB_URI || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27018/autopulse_local';
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(URI)) {
  console.error(`Refusing to seed a non-local database: ${URI.replace(/\/\/[^@]*@/, '//***@')}`);
  process.exit(1);
}
const DEALER = '66f00000000000000000d0a1';
const TAG = { pulseloop_demo: true, crm_local_seed: true };
const mdy = (d) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
const at = (s) => new Date(s);
const { ObjectId } = mongoose.Types;

await mongoose.connect(URI);
const db = mongoose.connection.db;
const old = await db.collection('customers').findOne({ dealer_id: DEALER, pulseloop_demo: true });
for (const name of ['customers', 'leads', 'deals', 'repairorders', 'serviceappointments', 'bookings', 'leadreminders', 'tradeins', 'emails', 'vehicles']) {
  await db.collection(name).deleteMany({ pulseloop_demo: true });
}
if (old) console.log('Replaced the earlier demo customer', String(old._id));

const staff = await db.collection('users').findOne({ email: 'sam.sales@autopulse.local' });
const customerId = new ObjectId();
await db.collection('customers').insertOne({
  _id: customerId, dealer_id: DEALER, name: 'Liam Anderson', first_name: 'Liam', last_name: 'Anderson', name_parts_from: 'staff',
  tier: 'platinum',
  emails: [{ value: 'liam.anderson@email.com', label: 'home', is_primary: true, source: 'seed' }],
  phones: [
    { value: '2035550147', label: 'mobile', is_primary: true, sms_opt_in: true, source: 'seed' },
    { value: '2035550199', label: 'home', is_primary: false, source: 'seed' },
    { value: '9145550273', label: 'work', is_primary: false, source: 'seed' },
  ],
  addresses: [{ _id: new ObjectId(), label: 'home', line1: '28 Maplewood Drive', city: 'Greenwich', state: 'CT', zip: '06830',
    county: 'Fairfield', is_primary: true, added_at: at('2024-03-14T15:22:00Z') }],
  preferred_communication_mode: 'sms', preferred_communication_mode_selected: true, followup_preference: 'sms', user_language: 'english',
  assigned_to: staff?._id || null, inbound_lead: true,
  extra: { dealervault: { customer_numbers: ['AP784563'] } },
  details: { note: 'Prefers weekend appointments. Ask about trade-in on the CR-V.' },
  createdAt: at('2024-03-14T15:22:00Z'), updatedAt: new Date(), ...TAG,
});

// Two vehicles: a 2024 Outlander SE serviced here (stock PM8312, last visit 10 Oct 2026) and the 2021 CR-V bought here.
const OUTLANDER = 'JA4J4UA86RZ012345';
const CRV = '7FARW2H85ME012345';
await db.collection('vehicles').insertOne({ dealerId: DEALER, vin: OUTLANDER, year: 2024, make: 'Mitsubishi', model: 'Outlander', trim: 'SE',
  stockNumber: 'PM8312', imagesSecure: ['https://placehold.co/640x420/jpg?text=2024+Mitsubishi+Outlander+SE'], removedAt: null, ...TAG });
await db.collection('deals').insertOne({ dealer_id: DEALER, deal_number: 'PL-D1001', vin: CRV, customer_number: 'AP784563',
  'Customer Number': 'AP784563', customer_id: customerId, 'Contract Date': '6/18/2024', 'Sales Price': '42,590.00',
  'Salesman 1 Name': 'Mercy Carill', 'First Name': 'Liam', 'Last Name': 'Anderson', 'County': 'Fairfield',
  'Address Line 1': '28 Maplewood Drive', City: 'Greenwich', State: 'CT', Zip: '06830', 'Cell Phone': '2035550147',
  'Deal Type': 'Finance', Term: '60', APR: '5.9', 'Monthly Payment': '689.00', 'Bank Name': 'Ally Financial', 'First Pay Date': '7/18/2024',
  Year: '2021', Make: 'Honda', Model: 'CR-V', 'Stock Number': 'PU4471', createdAt: at('2024-06-18T16:00:00Z'), ...TAG });
await db.collection('repairorders').insertMany([
  { dealer_id: DEALER, ro_number: 'PL-RO501', vin: CRV, customer_id: customerId, 'Open Date': '3/2/2026', 'Close Date': '3/2/2026',
    'Total Sale': '879.69', 'Customer Total Sale': '0.00', 'Service Advisor Name': 'Jessica Morales', Year: '2021', Make: 'Honda', Model: 'CR-V', ...TAG },
  { dealer_id: DEALER, ro_number: 'PL-RO502', vin: OUTLANDER, customer_id: customerId, 'Open Date': '10/10/2026', 'Close Date': '10/10/2026',
    'Total Sale': '389.76', 'Customer Total Sale': '389.76', 'Service Advisor Name': 'Jessica Morales', Year: '2024', Make: 'Mitsubishi', Model: 'Outlander', ...TAG },
]);
await db.collection('serviceappointments').insertOne({ dealer_id: DEALER, appointment_number: 'PL-A9001', vin: OUTLANDER, customer_id: customerId,
  'Appointment Date': mdy(at('2026-12-02T16:00:00Z')), 'Appointment Time': '11:00 AM', 'Service Advisor Name': 'Jessica Morales',
  'Comments': 'Oil change', Year: '2024', Make: 'Mitsubishi', Model: 'Outlander', createdAt: new Date(), ...TAG });

// Leads: one open (Cars.com, Contact Made - No Next Action), one closed.
const openLead = new ObjectId();
const closedLead = new ObjectId();
await db.collection('leads').insertMany([
  { _id: openLead, dealer_id: DEALER, customer_id: customerId, name: 'Liam Anderson', email: 'liam.anderson@email.com', phone: '+12035550147',
    source: 'Cars.com', lead_source: 'Cars.com', sub_source: 'SRP - Used', fe_lead_status: 'Contacted - No Next Action', status: 'Contacted - No Next Action',
    vehicle_year: '2024', vehicle_make: 'Mitsubishi', vehicle_model: 'Outlander', vehicle_trim: 'SE', assigned_to: staff?._id || null,
    followup_preference: 'sms', createdAt: at('2026-11-28T18:30:00Z'), updatedAt: at('2026-11-28T19:14:00Z'), ...TAG },
  { _id: closedLead, dealer_id: DEALER, customer_id: customerId, name: 'Liam Anderson', email: 'liam.anderson@email.com', phone: '+12035550147',
    source: 'Website', lead_source: 'Website', fe_lead_status: 'Closed - Lost', status: 'Closed - Lost',
    vehicle_year: '2023', vehicle_make: 'Mitsubishi', vehicle_model: 'Eclipse Cross', createdAt: at('2025-09-04T14:00:00Z'), updatedAt: at('2025-10-01T14:00:00Z'), ...TAG },
]);
await db.collection('bookings').insertOne({ dealer_id: DEALER, lead_id: String(openLead), customerName: 'Liam Anderson', email: 'liam.anderson@email.com',
  phone: '+12035550147', bookingDate: at('2026-12-05T05:00:00Z'), bookingTime: '11:00', booking_status: 'confirmed', appointment_type: 'sales',
  created_by: 'staff', created_by_name: 'Mercy Carill', createdAt: at('2026-11-28T19:44:00Z'), ...TAG });
await db.collection('leadreminders').insertOne({ dealer_id: DEALER, lead_id: openLead, due_at: at('2026-12-01T14:00:00Z'),
  note: 'Outbound call: review appraisal and discuss next steps for trade-in and new vehicle options.', assigned_to: staff?._id || null,
  createdAt: at('2026-11-26T15:05:00Z'), ...TAG });
await db.collection('tradeins').insertOne({ dealer_id: DEALER, customer_id: customerId, lead_id: openLead, vin: CRV, year: 2021, make: 'Honda',
  model: 'CR-V', trim: 'EX-L', miles: 38200, trade_acv_amount: 16800, trade_offer_amount: 16800, payoff_amount: 11250, lienholder: 'Ally Financial',
  status: 'open', createdAt: at('2026-11-26T15:00:00Z'), updatedAt: at('2026-11-26T15:00:00Z'), ...TAG });

// The timeline in the picture: text sent 28 Nov 2:14 PM, outbound call 26 Nov 10:02 AM; plus the lead's conversation.
const msg = (lead, when, body, extra) => ({ dealer_id: DEALER, lead_id: lead, mail_content: body, date: at(when), timestamp: at(when),
  read: true, message_id: `pl-${new ObjectId()}`, ...extra, ...TAG });
await db.collection('emails').insertMany([
  msg(openLead, '2026-11-28T18:30:00Z', "Hi, I'm interested in a used Mitsubishi Outlander. Do you have any available?",
    { communication_type: 'sms', status: 'incoming', sender: '+12035550147', subject: 'SMS Conversation' }),
  msg(openLead, '2026-11-28T18:32:00Z', 'Hi Liam! Yes, we have a 2024 Mitsubishi Outlander SE available. Would you like me to send you the details and set up a time to see it in person?',
    { communication_type: 'sms', status: 'sent', ai_generated: true, subject: 'SMS Conversation' }),
  msg(openLead, '2026-11-26T15:02:00Z', 'Called the customer ((203) 555-0147): Talked. Notes: Discussed trade-in and new vehicle options.',
    { communication_type: 'note', is_note: true, status: 'sent', message_by: staff?._id || null }),
  msg(openLead, '2026-11-28T19:14:00Z', 'Service reminder: Oil change due soon',
    { communication_type: 'sms', status: 'sent', department: 'service', message_by: staff?._id || null, subject: 'SMS Conversation' }),
]);

console.log(`Demo customer Liam Anderson: http://localhost:3100/dealer/customers/${customerId}`);
await mongoose.disconnect();
