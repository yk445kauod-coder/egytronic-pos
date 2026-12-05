// Small Arabic / English switch. Covers the sign-in, sale, cart and totals labels.
// Other screens are still English; they are listed as not translated in the README.
import { derived, writable } from 'svelte/store';

export type Lang = 'en' | 'ar';

const STORAGE_KEY = 'egytronic_lang';

const dict: Record<Lang, Record<string, string>> = {
  en: {},
  ar: {
    'Order': 'الطلب',
    'Select a table': 'اختر الطاولة',
    'Close': 'إغلاق',
    'No tables configured yet — add some in the admin panel.': 'لا توجد طاولات بعد — أضفها من لوحة الإدارة.',
    'items in order': 'أصناف في الطلب',
    'Subtotal': 'قبل الضريبة',
    'Total': 'الإجمالي',
    'Tap a menu item to add it to the order.': 'اضغط على صنف في القائمة لإضافته إلى الطلب.',
    'Quick customizations': 'تعديلات سريعة',
    'Note for the kitchen': 'ملاحظة للمطبخ',
    'Done': 'تم',
    'Enter your PIN to sign in': 'أدخل الرقم السري لتسجيل الدخول',
    'Sign in': 'تسجيل الدخول',
    'Checkout': 'الدفع',
    'Pay': 'ادفع',
    'VAT': 'ضريبة القيمة المضافة',
  },
};

function initial(): Lang {
  if (typeof localStorage === 'undefined') return 'en';
  return localStorage.getItem(STORAGE_KEY) === 'ar' ? 'ar' : 'en';
}

export const lang = writable<Lang>(initial());

lang.subscribe((value) => {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = value;
    document.documentElement.dir = value === 'ar' ? 'rtl' : 'ltr';
  }
  if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, value);
});

export function toggleLang() {
  lang.update((l) => (l === 'en' ? 'ar' : 'en'));
}

// Use as $tr('English text'); falls back to the English text when no translation exists.
export const tr = derived(lang, ($lang) => (text: string) => dict[$lang][text] ?? text);
