import mongoose from "mongoose";

const UserSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      unique: true,
      required: true,
      trim: true,
      lowercase: true,
    },
    name: { type: String, required: true },
    password: { type: String, required: true },
    type: {
      type: String,
      enum: ["admin", "dealer", "vendor"],
      required: true,
    },
    dv_dealer_id: { type: String, trim: true },
    phone: {
      type: String,
      validate: {
        validator: function(v) {
          if (!v) return true;
          return /^[\d\s+-]+$/.test(v);
        },
        message: props => `${props.value} is not a valid phone number!`
      }
    },
    desk_phone: { type: String, trim: true },
    desk_extension: { type: String, trim: true },
    website: {
      type: String,
      validate: {
        validator: function(v) {
          if (!v) return true;
          return /^(https?:\/\/)?([\da-z\.-]+)\.([a-z\.]{2,6})([\/\w \.-]*)*\/?$/.test(v);
        },
        message: props => `${props.value} is not a valid website URL!`
      }
    },

    role: { type: mongoose.Schema.Types.ObjectId, ref: "Role", required: false },
    parent_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    vendor_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    dealer_account_information: {
      type: Object,
      default: {},
      validate: {
        validator: function(v) {
          if (v && v.sms_conversion_phone) {
            let phone = v.sms_conversion_phone.toString().trim();

            phone = phone.replace(/[^\d+]/g, '');

            if (phone.startsWith('+1') && phone.length === 12) {
              return true;
            } else if (phone.startsWith('1') && phone.length === 11) {
              v.sms_conversion_phone = '+1' + phone.substring(1);
              return true;
            } else if (phone.length === 10) {
              v.sms_conversion_phone = '+1' + phone;
              return true;
            } else if (phone.startsWith('0') && phone.length === 11) {
              v.sms_conversion_phone = '+1' + phone.substring(1);
              return true;
            } else {
              return false;
            }
          }
          return true;
        },
        message: props => 'SMS conversion phone must be a valid 10-digit number (will be formatted as +1XXXXXXXXXX)'
      }
    },
    current_subscription: { type: mongoose.Schema.Types.ObjectId, ref: "Subscription" },
    stripe_customer_id: { type: String },
    package_dealers_allowed: { type: Number, default: 0 },
    package_dealers_used: { type: Number, default: 0 },
    package_expiry: { type: Date },
    setting: { type: Object, default: {} },
    work_schedule: { type: Object, default: undefined },
    departments: { type: [String], enum: ['sales', 'service', 'parts'], default: undefined },
    reports_to: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: undefined },
    login_disabled: { type: Boolean, default: undefined },
    is_deleted: { type: Boolean, default: undefined },
    deleted_at: { type: Date, default: undefined },
    deleted_email: { type: String, default: undefined },
    away: { type: new mongoose.Schema({ kind: { type: String, enum: ['sick', 'vacation', 'other'] }, since: Date,
      return_at: { type: Date, default: null }, note: String, set_by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      set_by_name: String, time_off_id: { type: mongoose.Schema.Types.ObjectId, default: undefined } }, { _id: false }), default: undefined },
    time_off: { type: [new mongoose.Schema({ kind: { type: String, enum: ['sick', 'vacation', 'other'] }, from_day: String, to_day: String,
      from: Date, to: { type: Date, default: null }, note: String, set_by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      set_by_name: String, at: Date, cancelled_at: Date, cancelled_by_name: String, ended_at: Date, started_at: Date })], default: undefined },
    away_history: { type: [new mongoose.Schema({ kind: String, since: Date, return_at: Date, back_at: Date, back_how: String,
      by_name: String }, { _id: false })], default: undefined },
    ai_mode: { type: String, enum: ["off", "shadow", "live"], default: "off" },
    connect_enabled: { type: Boolean, default: false },
    connect_changed: { type: Object, default: undefined },
    lead_assignment: { type: Object, default: undefined },
    account_status: { type: String, enum: ["active", "paused", "deactivated"], default: "active" },
    account_status_history: { type: [new mongoose.Schema({ from: String, to: String, reason: String, by_name: String,
      at: { type: Date, default: Date.now } }, { _id: false })], default: undefined },
    otp: { type: String, default: null },
    otpExpiresAt: { type: Date, default: null },
    otpAttempts: { type: Number, default: 0 },
    resetToken: { type: String, default: null },
    resetTokenExpires: { type: Date, default: null },
    branding_information:{ type: Object, default: {} },
    appointment_reminder_settings: { type: Object, default: {} },
    managerial_review_settings: { type: Object, default: {} },
    report_schedule_settings: {
      enabled: { type: Boolean, default: false },
      default_email: { type: String, default: "" },
      timezone: { type: String, default: "America/New_York" },
      schedules: [
        {
          id: { type: String, required: true },
          active: { type: Boolean, default: false },
          frequency: {
            type: String,
            enum: ["daily", "weekly", "monthly", "yearly"],
            required: true
          },
          time: {
            type: String,
            required: true,
            validate: {
              validator: function(v) {
                return /^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/.test(v);
              },
              message: props => `${props.value} is not a valid time format! Use HH:MM`
            }
          },
          days: {
            type: [String],
            default: []
          }
        }
      ],
      include_metrics: {
        leads: { type: Boolean, default: true },
        conversations: { type: Boolean, default: true },
        vehicles: { type: Boolean, default: true },
        revenue: { type: Boolean, default: true }
      },
      custom_message: { type: String, default: "" },
      last_settings_updated: { type: Date, default: null },
      daily_email_mode: { type: String, enum: ["off", "internal", "live"], default: "off" },
      daily_email_mode_updated_at: { type: Date, default: null },
      daily_email_mode_updated_by: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }
    }
  },
  { timestamps: true }
);

UserSchema.index(
  { dv_dealer_id: 1 },
  { unique: true, partialFilterExpression: { type: "dealer", dv_dealer_id: { $type: "string" } } }
);

UserSchema.pre("validate", function (next) {
  if (this.email != null && typeof this.email === "string") {
    this.email = this.email.trim().toLowerCase();
  }
  next();
});

const normalizeUpdateEmail = (update) => {
  if (!update || typeof update !== "object") return;
  if (update.email != null && typeof update.email === "string") {
    update.email = update.email.trim().toLowerCase();
  }
  if (update.$set?.email != null && typeof update.$set.email === "string") {
    update.$set.email = update.$set.email.trim().toLowerCase();
  }
};

UserSchema.pre(["findOneAndUpdate", "findByIdAndUpdate", "updateOne"], function (next) {
  normalizeUpdateEmail(this.getUpdate());
  next();
});

UserSchema.pre('save', function(next) {
  next();
});

export default mongoose.models.User || mongoose.model("User", UserSchema);
