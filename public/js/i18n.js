// Screen text in English and Arabic. Arabic switches the page to right-to-left.
const STR = {
  en: {
    cur: 'EGP', app: 'Egytronic POS', lang_switch: 'عربي', online: 'Online', offline: 'Offline', pending: 'waiting to send',
    setup_title: 'First-time setup', setup_btn: 'Create owner account', name: 'Name', pin: 'PIN (4-8 digits)', pin_again: 'Repeat PIN',
    pin_mismatch: 'The two PINs are different.', choose_staff: 'Who is working?', enter_pin: 'Enter PIN', wrong_pin: 'Wrong PIN.',
    too_many: 'Too many wrong tries. Wait 15 minutes.', logout: 'Log out', login_needed: 'Sign in again.',
    nav_sell: 'Sell', nav_tables: 'Tables', nav_invoices: 'Invoices', nav_shifts: 'Shift', nav_reports: 'Reports', nav_admin: 'Admin',
    all: 'All', search_ph: 'Name or barcode', new_sale: 'New sale', empty_order: 'No items yet.', no_products: 'No products yet. Add them in Admin.',
    qty: 'Qty', remove: 'Remove', subtotal: 'Subtotal', discounts: 'Discounts', tax: 'Tax (included)', total: 'Total',
    pay: 'Pay', pay_cash: 'Cash', pay_card: 'Card', pay_split: 'Cash and card', received: 'Cash received', card_amt: 'Card amount',
    change: 'Change', confirm_pay: 'Confirm payment', cancel: 'Cancel', paid_ok: 'Paid', receipt: 'Receipt', print: 'Print', close: 'Close',
    table: 'Table', free: 'Free', busy: 'Busy', conflict: 'Two open tabs!', open_table: 'Open', no_table: 'Sale (no table)',
    transfer_table: 'Move to table', pick_table: 'Choose a free table', merge_tab: 'Merge bill from', pick_tab: 'Choose an open bill',
    move_items: 'Move selected items to', pick_target: 'Choose a bill', transfer_waiter: 'Give to waiter', pick_staff: 'Choose a person',
    pay_selected: 'Pay selected items alone', select_lines: 'Tick the items to pay alone', invoice_disc: 'Whole-bill discount',
    disc_pct: '%', disc_fixed: 'EGP', save: 'Save', apply: 'Apply', done: 'Done', line_disc: 'Discount %',
    number: 'Number', date: 'Date', status: 'Status', st_paid: 'Paid', st_voided: 'Voided', all_status: 'All',
    search_inv: 'Search number or item', refund: 'Refund', refund_qty: 'Qty to refund', reason: 'Reason', reason_req: 'Write a reason.',
    void_btn: 'Void invoice', void_done: 'Invoice voided.', refund_done: 'Refund saved.', void_blocked: 'Refunded invoices cannot be voided.',
    refunded: 'Refunded', nothing_open: 'Nothing refunded yet.', no_invoices: 'No invoices.',
    open_shift: 'Open shift', opening_cash: 'Opening cash', close_shift: 'Close shift', counted: 'Cash counted', expected: 'Expected cash',
    difference: 'Difference', no_shift: 'No shift is open.', shift_since: 'Open since', shift_done: 'Shift closed.',
    from: 'From', to: 'To', show: 'Show', by_day: 'By day', by_item: 'By item', by_payment: 'By payment', csv: 'Download CSV',
    sales: 'Sales', refunds: 'Refunds', net: 'Net', gross: 'Gross', invoices_n: 'Invoices', method_cash: 'Cash', method_card: 'Card',
    src_server: 'From the server', src_device: 'From this device (offline)', no_perm: 'Only the admin can see this.',
    products: 'Products', categories: 'Categories', tables_admin: 'Tables', staff: 'Staff', settings: 'Shop settings', backups: 'Backups',
    backup_now: 'Back up now', download: 'Download', restore: 'Restore', restore_warn: 'Restoring replaces all data. Type RESTORE to confirm.',
    name_en: 'Name (English)', name_ar: 'Name (Arabic)', price: 'Price (EGP)', barcode: 'Barcode', tax_pct: 'Tax %', category: 'Category',
    add: 'Add', active: 'Active', off: 'Off', role: 'Role', role_admin: 'Admin', role_cashier: 'Cashier', role_waiter: 'Waiter',
    reset_pin: 'New PIN (optional)', shop_name: 'Shop name', tax_incl: 'Prices include tax', saved: 'Saved.', rejected: 'Not accepted by the server',
    last_admin: 'There must always be one active admin.', err_generic: 'Something went wrong. Try again.', bad_pin: 'PIN must be 4-8 digits.',
    offline_note: 'You are offline. Everything keeps working and is saved on this device.', need_online: 'This needs the internet.', retry: 'Try again', split_equal: 'Split equally between', people: 'people', method: 'Method', loading: 'Loading…',
    cannot_add: 'Cannot add that item.', no_open_bills: 'No other open bill.', no_free_table: 'No free table.',
    confirm_count: 'Count the cash in the drawer.', restored: 'Data restored from the file.', sale_saved: 'Sale saved.',
    saved_here: 'Saved on this device', no_active_staff: 'No active staff yet. Ask the admin to add you.',
    backup_help: 'Save a copy of all data to a file. Keep the file private: it holds staff PIN codes in protected form.',
    backup_file: 'Backup file to restore', backup_done: 'Backup file saved.', choose_file: 'Choose a backup file first.',
    bad_name: 'Enter a name (up to 60 characters).', bad_role: 'Choose a role.', bad_backup: 'This file is not a valid backup.',
    already_set_up: 'This device is already set up.',
    err_refund: 'Could not refund: check the quantities.', err_cash: 'Cash is less than the amount due.', err_card: 'Card amount is more than the total.',
    err_split: 'Cannot split these items.', err_transfer: 'Cannot move the tab.', err_money: 'The amounts are not valid.',
  },
  ar: {
    cur: 'ج.م', app: 'إجيترونيك للكاشير', lang_switch: 'English', online: 'متصل', offline: 'غير متصل', pending: 'في انتظار الإرسال',
    setup_title: 'الإعداد لأول مرة', setup_btn: 'إنشاء حساب المالك', name: 'الاسم', pin: 'الرقم السري (من 4 إلى 8 أرقام)', pin_again: 'أعد الرقم السري',
    pin_mismatch: 'الرقمان السريان مختلفان.', choose_staff: 'مين شغال دلوقتي؟', enter_pin: 'اكتب الرقم السري', wrong_pin: 'الرقم السري غلط.',
    too_many: 'محاولات كتير غلط. استنى 15 دقيقة.', logout: 'خروج', login_needed: 'سجّل الدخول تاني.',
    nav_sell: 'البيع', nav_tables: 'الترابيزات', nav_invoices: 'الفواتير', nav_shifts: 'الوردية', nav_reports: 'التقارير', nav_admin: 'الإدارة',
    all: 'الكل', search_ph: 'اسم المنتج أو الباركود', new_sale: 'بيع جديد', empty_order: 'مفيش حاجات لسه.', no_products: 'مفيش منتجات لسه. ضيفها من الإدارة.',
    qty: 'الكمية', remove: 'شيل', subtotal: 'الإجمالي قبل الخصم', discounts: 'الخصومات', tax: 'الضريبة (داخلة في السعر)', total: 'الإجمالي',
    pay: 'ادفع', pay_cash: 'كاش', pay_card: 'فيزا', pay_split: 'كاش وفيزا', received: 'المبلغ المستلم كاش', card_amt: 'مبلغ الفيزا',
    change: 'الباقي', confirm_pay: 'تأكيد الدفع', cancel: 'إلغاء', paid_ok: 'تم الدفع', receipt: 'الإيصال', print: 'طباعة', close: 'قفل',
    table: 'ترابيزة', free: 'فاضية', busy: 'مشغولة', conflict: 'فيه حسابين مفتوحين!', open_table: 'افتح', no_table: 'بيع (من غير ترابيزة)',
    transfer_table: 'انقل لترابيزة', pick_table: 'اختار ترابيزة فاضية', merge_tab: 'ادمج حساب من', pick_tab: 'اختار حساب مفتوح',
    move_items: 'انقل الأصناف المختارة إلى', pick_target: 'اختار الحساب', transfer_waiter: 'حوّل للجرسون', pick_staff: 'اختار الشخص',
    pay_selected: 'ادفع الأصناف المختارة لوحدها', select_lines: 'علّم الأصناف اللي هتدفعها لوحدها', invoice_disc: 'خصم على الفاتورة كلها',
    disc_pct: '%', disc_fixed: 'ج.م', save: 'حفظ', apply: 'تطبيق', done: 'تم', line_disc: 'خصم %',
    number: 'الرقم', date: 'التاريخ', status: 'الحالة', st_paid: 'مدفوعة', st_voided: 'ملغاة', all_status: 'الكل',
    search_inv: 'ابحث بالرقم أو الصنف', refund: 'استرداد', refund_qty: 'الكمية المطلوب استردادها', reason: 'السبب', reason_req: 'اكتب السبب.',
    void_btn: 'إلغاء الفاتورة', void_done: 'اتلغت الفاتورة.', refund_done: 'اتسجل الاسترداد.', void_blocked: 'الفاتورة اللي فيها استرداد ما ينفعش تتلغى.',
    refunded: 'مُسترد', nothing_open: 'مفيش استرداد لسه.', no_invoices: 'مفيش فواتير.',
    open_shift: 'افتح الوردية', opening_cash: 'الكاش الأول', close_shift: 'اقفل الوردية', counted: 'الكاش اللي عدّيته', expected: 'الكاش المتوقع',
    difference: 'الفرق', no_shift: 'مفيش وردية مفتوحة.', shift_since: 'مفتوحة من', shift_done: 'اتقفلت الوردية.',
    from: 'من', to: 'إلى', show: 'اعرض', by_day: 'حسب اليوم', by_item: 'حسب الصنف', by_payment: 'حسب طريقة الدفع', csv: 'تحميل CSV',
    sales: 'المبيعات', refunds: 'الاستردادات', net: 'الصافي', gross: 'الإجمالي', invoices_n: 'الفواتير', method_cash: 'كاش', method_card: 'فيزا',
    src_server: 'من السيرفر', src_device: 'من الجهاز (من غير نت)', no_perm: 'الإدارة بس اللي تشوف ده.',
    products: 'المنتجات', categories: 'الأقسام', tables_admin: 'الترابيزات', staff: 'الموظفين', settings: 'إعدادات المحل', backups: 'النسخ الاحتياطي',
    backup_now: 'اعمل نسخة دلوقتي', download: 'تحميل', restore: 'استرجاع', restore_warn: 'الاسترجاع بيمسح كل البيانات الحالية. اكتب RESTORE للتأكيد.',
    name_en: 'الاسم بالإنجليزي', name_ar: 'الاسم بالعربي', price: 'السعر (ج.م)', barcode: 'الباركود', tax_pct: 'الضريبة %', category: 'القسم',
    add: 'إضافة', active: 'مفعّل', off: 'موقوف', role: 'الدور', role_admin: 'مدير', role_cashier: 'كاشير', role_waiter: 'جرسون',
    reset_pin: 'رقم سري جديد (اختياري)', shop_name: 'اسم المحل', tax_incl: 'الأسعار شاملة الضريبة', saved: 'اتحفظ.', rejected: 'السيرفر ما قبلش دول',
    last_admin: 'لازم يفضل مدير مفعّل واحد على الأقل.', err_generic: 'حصلت مشكلة. جرّب تاني.', bad_pin: 'الرقم السري لازم يكون من 4 لـ 8 أرقام.',
    offline_note: 'إنت مش متصل بالنت. كل حاجة شغالة وبتتحفظ على الجهاز.', need_online: 'ده محتاج نت.', retry: 'جرّب تاني', split_equal: 'قسّم بالتساوي على', people: 'أشخاص', method: 'الطريقة', loading: 'جاري التحميل…',
    cannot_add: 'مش ممكن تضيف الصنف ده.', no_open_bills: 'مفيش حساب مفتوح تاني.', no_free_table: 'مفيش ترابيزة فاضية.',
    confirm_count: 'عدّ الكاش اللي في الدرج.', restored: 'البيانات اتسترجعت من الملف.', sale_saved: 'البيع اتحفظ.',
    saved_here: 'متحفظ على الجهاز ده', no_active_staff: 'مفيش موظفين مفعّلين لسه. اطلب من المدير يضيفك.',
    backup_help: 'احفظ نسخة من كل البيانات في ملف. خلّي الملف خاص: فيه الأرقام السرية للموظفين بشكل مشفّر.',
    backup_file: 'ملف النسخة الاحتياطية اللي هيتسترجع', backup_done: 'ملف النسخة الاحتياطية اتحفظ.', choose_file: 'اختار ملف النسخة الاحتياطية الأول.',
    bad_name: 'اكتب اسم (60 حرف كحد أقصى).', bad_role: 'اختار الدور.', bad_backup: 'الملف ده مش نسخة احتياطية صحيحة.',
    already_set_up: 'الجهاز ده متجهز قبل كده.',
    err_refund: 'الاسترداد ما اتعملش: راجع الكميات.', err_cash: 'الكاش أقل من المطلوب.', err_card: 'مبلغ الفيزا أكبر من الإجمالي.',
    err_split: 'مش ممكن تفصل الأصناف دي.', err_transfer: 'مش ممكن ننقل الحساب.', err_money: 'المبالغ مش صحيحة.',
  },
};

let current = localStorage.getItem('lang') === 'en' ? 'en' : 'ar';

export function currentLang() {
  return current;
}

export function setLang(l) {
  current = l === 'en' ? 'en' : 'ar';
  localStorage.setItem('lang', current);
  document.documentElement.lang = current;
  document.documentElement.dir = current === 'ar' ? 'rtl' : 'ltr';
}

export function t(key) {
  return STR[current][key] ?? STR.en[key] ?? key;
}

// Product or category name in the current language, falling back to the other one.
export function itemName(obj) {
  if (!obj) return '';
  return (current === 'ar' ? obj.name_ar || obj.name_en : obj.name_en || obj.name_ar) || '';
}
