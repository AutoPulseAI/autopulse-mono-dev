export const USE_AI = 'Use AutoPulse AI';
export const ASSIGN_RULES = 'Lead assignment rules';
export const MERGE_DUPLICATES = 'Merge Duplicates';
export const DUPLICATE_ALERTS = 'Duplicate Alerts';
export const MANAGE_FORMS = 'Manage Forms';
export const LEAD_PAGES = Object.freeze({
  lead_panel: 'Page: Lead Panel',
  lead_list: 'Page: Lead List',
  add_lead: 'Page: Add Lead',
  import_leads: 'Page: Import Leads',
  lead_sources: 'Page: Lead Sources',
});
const LP = LEAD_PAGES;
export const LEAD_PANEL_FOR_ALL = Object.freeze([LP.lead_panel, LP.lead_list, LP.add_lead]);
export const LEAD_PANEL_MANAGERS = Object.freeze([LP.import_leads, LP.lead_sources]);
export const ADDED_DEFAULTS = Object.freeze([ASSIGN_RULES, MERGE_DUPLICATES, DUPLICATE_ALERTS, MANAGE_FORMS, ...Object.values(LEAD_PAGES)]);

export const PAGE_PERMISSIONS = Object.freeze({
  sales_dashboard: 'Page: Sales Dashboard',
  service_dashboard: 'Page: Service Dashboard',
  desk_log: 'Page: Desk Log',
  service_customers: 'Page: Service Customers',
  service_appointments: 'Page: Service Appointments',
  parts_inventory: 'Page: Parts Inventory',
  sold_customers: 'Page: Sold Customers',
  inventory: 'Page: Inventory',
  activity: 'Page: Activity',
});

export const NEW_PERMISSIONS = Object.freeze([USE_AI, ...Object.values(PAGE_PERMISSIONS), ...Object.values(LEAD_PAGES)]);
export const TOP_DEFAULTS = Object.freeze([ASSIGN_RULES, MERGE_DUPLICATES, DUPLICATE_ALERTS, MANAGE_FORMS]);

export const READ_ONLY_LEADS = 'View All Leads (Read Only)';

export const TOGGLE_GROUPS = Object.freeze([['lead_panel', 'Lead panel'], ['leads', 'Leads'], ['customers', 'Customers'], ['pages', 'Pages'], ['admin', 'Admin']]);

export const TOGGLES = Object.freeze([
  { perm: 'Manage Leads', label: 'Work every lead in their scope', group: 'scope', viewOnly: READ_ONLY_LEADS },
  { perm: 'View Assigned Leads', label: 'Work their own leads', group: 'scope' },
  { perm: LP.lead_panel, label: 'Lead panel (Leads menu)', group: 'lead_panel' },
  { perm: LP.lead_list, label: 'Lead List', group: 'lead_panel', parent: LP.lead_panel },
  { perm: LP.add_lead, label: 'Add Lead', group: 'lead_panel', parent: LP.lead_panel },
  { perm: LP.import_leads, label: 'Import Leads', group: 'lead_panel', parent: LP.lead_panel },
  { perm: ASSIGN_RULES, label: 'Lead Assignment', group: 'lead_panel', parent: LP.lead_panel },
  { perm: LP.lead_sources, label: 'Lead Sources', group: 'lead_panel', parent: LP.lead_panel },
  { perm: 'Assign Leads', label: 'Assign / reassign a lead', group: 'leads' },
  { perm: 'Bulk Reassign Leads', label: 'Reassign many leads at once', group: 'leads' },
  { perm: MERGE_DUPLICATES, label: 'Review and merge duplicates', group: 'leads' },
  { perm: DUPLICATE_ALERTS, label: 'Duplicate alerts', group: 'leads' },
  { perm: 'Dismiss Tasks', label: 'Dismiss tasks', group: 'leads' },
  { perm: 'Manage Customer Conversation', label: 'Text, email and call customers', group: 'customers' },
  { perm: 'Manage Appoinment', label: 'Appointments', group: 'customers' },
  { perm: USE_AI, label: 'Use AutoPulse AI', group: 'customers' },
  { perm: PAGE_PERMISSIONS.sales_dashboard, label: 'Sales Dashboard', group: 'pages' },
  { perm: PAGE_PERMISSIONS.desk_log, label: 'Desk Log', group: 'pages' },
  { perm: PAGE_PERMISSIONS.sold_customers, label: 'Sold Customers', group: 'pages' },
  { perm: PAGE_PERMISSIONS.inventory, label: 'Inventory', group: 'pages' },
  { perm: PAGE_PERMISSIONS.service_dashboard, label: 'Service Dashboard', group: 'pages' },
  { perm: PAGE_PERMISSIONS.service_customers, label: 'Service Customers', group: 'pages' },
  { perm: PAGE_PERMISSIONS.service_appointments, label: 'Service Appointments', group: 'pages' },
  { perm: PAGE_PERMISSIONS.parts_inventory, label: 'Parts Inventory', group: 'pages' },
  { perm: PAGE_PERMISSIONS.activity, label: 'Activity (who did what)', group: 'pages' },
  { perm: 'Manage Employee', label: 'Employees', group: 'admin' },
  { perm: "Manage Employee's  Role", label: 'Job roles and permissions', group: 'admin' },
  { perm: 'Manage Follow-up setting', label: 'Settings and report schedule', group: 'admin' },
  { perm: MANAGE_FORMS, label: 'Forms library', group: 'admin' },
  { perm: 'Manage Account Information', label: 'Dealership settings', group: 'admin' },
  { perm: 'Manage Email Accounts', label: 'Email accounts', group: 'admin' },
  { perm: 'Manage Message Template', label: 'Message templates', group: 'admin' },
  { perm: 'Manage Subscription', label: 'Subscription', group: 'admin' },
  { perm: 'Manage Support Ticket', label: 'Support tickets', group: 'admin' },
]);

export const LEAD_SCOPES = Object.freeze([['own', 'Own leads + Bucket'], ['department', 'Whole department'], ['all', 'Everything'], ['none', 'No leads']]);

export function scopePermissions(scope, viewOnly) {
  if (scope === 'none') return [];
  if (scope === 'own') return ['View Assigned Leads'];
  return [viewOnly ? READ_ONLY_LEADS : 'Manage Leads'];
}


const P = PAGE_PERMISSIONS;
const SALES_PAGES = [P.sales_dashboard, P.desk_log, P.sold_customers, P.inventory];
const SERVICE_PAGES = [P.service_dashboard, P.service_customers, P.service_appointments, P.parts_inventory];
export const DEPARTMENT_PAGES = Object.freeze({ sales: SALES_PAGES, service: [P.service_dashboard, P.service_customers, P.service_appointments], parts: [P.parts_inventory] });
const WORK = ['Manage Appoinment', 'Manage Customer Conversation', USE_AI];
const PANEL = LEAD_PANEL_FOR_ALL;
const MANAGER = [...LEAD_PANEL_FOR_ALL, ...LEAD_PANEL_MANAGERS, 'Manage Leads', 'Assign Leads', 'Bulk Reassign Leads', 'Dismiss Tasks', 'Manage Employee', 'Page: Activity', ASSIGN_RULES,
  MERGE_DUPLICATES, DUPLICATE_ALERTS, ...WORK];

export const JOB_ROLES = Object.freeze([
  { key: 'general_manager', name: 'General Manager', department: null, level: 'gm',
    permissions: [...new Set([...MANAGER, ...SALES_PAGES, ...SERVICE_PAGES, "Manage Employee's  Role",
      'Manage Follow-up setting', 'Manage Account Information', MANAGE_FORMS, 'Manage Email Accounts', 'Manage Message Template',
      'Manage Subscription', 'Manage Support Ticket'])] },
  { key: 'sales_manager', name: 'Sales Manager', department: 'sales', level: 'manager',
    permissions: [...MANAGER, ...SALES_PAGES, 'Manage Follow-up setting'] },
  { key: 'salesperson', name: 'Salesperson', department: 'sales', level: 'staff',
    permissions: [...PANEL, 'View Assigned Leads', ...WORK, ...SALES_PAGES] },
  { key: 'bdc_agent', name: 'BDC Agent', department: 'sales', level: 'bdc',
    permissions: [...PANEL, 'View Assigned Leads', 'Assign Leads', ...WORK, P.sales_dashboard, P.desk_log, P.inventory] },
  { key: 'fi_manager', name: 'F&I Manager', department: 'sales', level: 'staff',
    permissions: [...PANEL, 'View Assigned Leads', 'Manage Appoinment', 'Manage Customer Conversation', P.desk_log, P.sold_customers, P.inventory] },
  { key: 'service_manager', name: 'Service Manager', department: 'service', level: 'manager',
    permissions: [...MANAGER, ...SERVICE_PAGES, 'Manage Follow-up setting'] },
  { key: 'service_advisor', name: 'Service Advisor', department: 'service', level: 'staff',
    permissions: [...PANEL, 'View Assigned Leads', ...WORK, ...SERVICE_PAGES] },
  { key: 'service_bdc_agent', name: 'Service BDC Agent', department: 'service', level: 'bdc',
    permissions: [...PANEL, 'View Assigned Leads', 'Assign Leads', ...WORK, ...SERVICE_PAGES] },
  { key: 'technician', name: 'Technician', department: 'service', level: 'service_only',
    permissions: [...PANEL, P.service_customers, P.service_appointments] },
  { key: 'dispatcher', name: 'Dispatcher', department: 'service', level: 'service_only',
    permissions: [...PANEL, P.service_customers, P.service_appointments, P.service_dashboard] },
]);

export const LEVEL_RANK = Object.freeze({ gm: 3, manager: 2, bdc: 1, staff: 1, service_only: 1 });
export const AWAY_KINDS = Object.freeze({ sick: 'Away – Sick', vacation: 'Away – Vacation', other: 'Away – Other' });

export function jobRoleByKey(key) {
  return JOB_ROLES.find((r) => r.key === key) || null;
}

export function permissionsWithLegacyPages(names, role) {
  if (role?.job_role || role?.level) return names;
  const pages = NEW_PERMISSIONS.filter((n) => n !== PAGE_PERMISSIONS.activity || names.includes('Manage Leads'));
  return [...new Set([...names, ...pages])];
}

export function isAway(user) {
  return user?.away?.kind ? true : false;
}

export function awayLabel(user) {
  if (!isAway(user)) return null;
  const kind = AWAY_KINDS[user.away.kind] || 'Away';
  if (!user.away.return_at) return `${kind} – return unknown`;
  return `${kind} – returns ${new Date(user.away.return_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

export function dueBack(user, now = new Date()) {
  if (!isAway(user)) return false;
  return !user.away.return_at || new Date(user.away.return_at) <= now;
}

export function leadScopeLevel(role) {
  if (role?.lead_scope) return role.lead_scope;
  if (!role?.level) return null;
  if (role.level === 'gm') return 'all';
  if (role.level === 'manager' || role.level === 'bdc') return 'department';
  if (role.level === 'service_only') return 'none';
  return 'own';
}

export function grantable(granterNames, wanted) {
  const have = new Set(granterNames);
  return wanted.filter((n) => have.has(n));
}
