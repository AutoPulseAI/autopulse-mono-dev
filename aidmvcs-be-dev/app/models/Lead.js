  import mongoose from 'mongoose';

  const leadSchema = new mongoose.Schema(
    {
      name: { type: String }, // Optional: You can make this required if needed
      first_name: { type: String, default: undefined },
      middle_name: { type: String, default: undefined },
      last_name: { type: String, default: undefined },
      email: { type: String }, // Optional: You can make this required if needed
      phone: { type: String }, // Optional: You can make this required if needed
      source: { type: String, default: 'email' }, // Default value for source
      sub_source: { type: String, default: null },
      in_market: { type: Boolean, default: undefined },
      in_market_at: { type: Date, default: undefined },
      vehicles_of_interest: { type: [new mongoose.Schema({ year: String, make: String, model: String, series: String, trim: String,
        body: String, condition: String, certified: String, miles: String, color: String, interior_color: String, engine: String,
        drivetrain: String, transmission: String, fuel: String, mpg_city: String, mpg_highway: String, seats: String,
        model_code: String, price: String, age: String, location: String, from_inventory: Boolean,
        vin: String, stock: String, added_by_name: String, at: { type: Date, default: Date.now } })], default: undefined },
      campaign: { type: String, default: null },
      campaign_set_by: { type: String, default: undefined }, // 'code' (on arrival) | 'staff'
      contact_type: { type: String, enum: ['internet', 'phone', 'walk_in', null], default: null },
      department: { type: String, enum: ['sales', 'service', 'parts', null], default: undefined },
      department_set_by: { type: String, default: undefined },
      department_at: { type: Date, default: undefined },

      dealer_id:{ type: String },
      customer_id: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Customer',
        default: null,
      },
      statusChangedAt:{type:Date},

      migration_batch: { type: String, default: null },

      assigned_to: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
      },
      bdc_agent: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: undefined },
      salesperson: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: undefined },
      wrong_number: { type: Object, default: undefined },
      closed_reason: { type: String, default: undefined },
      fi_manager: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: undefined },
      vehicle_status: { type: String, enum: ['available', 'in_transit', null], default: undefined },
      manager: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: undefined },

      data: { type: mongoose.Schema.Types.Mixed },
    },
    { strict: false, timestamps: true }
  );

  leadSchema.index({ dealer_id: 1, customer_id: 1 });
  leadSchema.index({ dealer_id: 1, department: 1, createdAt: -1 });
  leadSchema.pre('save', async function departmentOnArrival() {
    if (!this.isNew || this.get('department')) return;
    const { departmentFromSource } = await import('../lib/departmentRouting.js');
    const dept = departmentFromSource(this.toObject());
    this.set('department', dept || 'sales');
    this.set('department_set_by', dept ? 'source' : 'default');
    this.set('department_at', new Date());
  });
  leadSchema.pre('save', async function campaignOnArrival() {
    if (!this.isNew || this.get('campaign') || !this.get('dealer_id')) return;
    try {
      const { campaignForLead } = await import('../lib/leadCampaign.js');
      const name = await campaignForLead(this.get('dealer_id'), this.toObject());
      if (name) { this.set('campaign', name); this.set('campaign_set_by', 'code'); }
    } catch { /* the lead is saved without a campaign */ }
  });
  leadSchema.pre('save', async function assignmentOnArrival() {
    if (!this.isNew || this.get('assigned_to') || !this.get('dealer_id')) return;
    try {
      const { chooseForNewLead } = await import('../lib/leadAssignment.js');
      const choice = await chooseForNewLead({ ...this.toObject(), _id: this._id });
      if (!choice) return;
      if (choice.pick) {
        this.set('assigned_to', new mongoose.Types.ObjectId(choice.pick._id));
        if (choice.rule?.department !== 'service' && !this.get('bdc_agent')) this.set('bdc_agent', new mongoose.Types.ObjectId(choice.pick._id));
      }
      this.$locals.assignment = choice;
    } catch { /* the lead is saved without an owner, in the Bucket */ }
  });
  leadSchema.post('save', function recordAssignment(doc) {
    const choice = doc?.$locals?.assignment;
    if (!choice) return;
    doc.$locals.assignment = null;
    setTimeout(() => import('../lib/leadAssignment.js').then((m) => m.recordAutoAssignment(doc.toObject(), choice)).catch(() => null), 2500);
  });
  leadSchema.pre('save', function rememberNew() { this.$locals.wasNew = this.isNew; });
  leadSchema.post('save', function newDepartmentLead(doc) {
    if (!doc?.$locals?.wasNew || !['service', 'parts'].includes(doc.department)) return;
    doc.$locals.wasNew = false;
    import('../lib/departments.js').then((m) => m.notifyDepartment({ dealerId: doc.dealer_id, lead: doc.toObject(),
      department: doc.department, arrived: true })).catch(() => null);
  });

  const Lead = mongoose.models.Lead || mongoose.model('Lead', leadSchema);

  export default Lead;
