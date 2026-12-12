// Static Vite URL imports and direct public asset paths ensure identical URLs across SSR and client hydration.
import robot from '../images/Robot.png?url';
import logoSymbol from '../images/Logo symbol.PNG?url';
import ticketFormat from '../images/ticket-format.webp?url';
import membershipCard from '../images/membership-card.webp?url';
import calendar from '../images/calendar.png?url';
import menuCover from '../images/menu-cover.webp?url';
import menuQr from '../images/menu-qr-code.webp?url';
import loginSceneDark from '../images/login-hero-dark.webp?url';
import loginSceneLight from '../images/login-hero-light.webp?url';

import dashboardAr from '../images/dashboard shortcut arabic.PNG?url';
import dashboardEn from '../images/dashboard shortcut english.PNG?url';

import espresso from '../images/menu-espresso.webp?url';
import hotDrinks from '../images/menu-hot-drinks.webp?url';
import icedCoffee from '../images/menu-iced-coffee.webp?url';
import frappe from '../images/menu-frappe.webp?url';
import milkshakes from '../images/menu-milkshakes.webp?url';
import mojito from '../images/menu-mojito.webp?url';
import icecream from '../images/menu-icecream.webp?url';
import waffle from '../images/menu-waffle.webp?url';
import pancakes from '../images/menu-pancakes.webp?url';
import cheesecake from '../images/menu-cheesecake.webp?url';
import popcorn from '../images/menu-popcorn.webp?url';
import cottonCandy from '../images/menu-cotton-candy.webp?url';

// Custom transparent 3D PLAYPAUSE shortcut and floating messenger icons.
const iconPricing = '/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__1__1f82a625.png';
const iconMenu = '/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__2__67726b7e.png';
const iconTeam = '/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__3__4486302c.png';
const iconChat = '/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__4__3e44e84b.png';
const iconReports = '/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__5__ea5a186f.png';
const iconKids = '/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__6__cb057203.png';
const iconCafe = '/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__7__28672ced.png';
const iconShifts = '/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__8__e3a01dfd.png';
const iconInventory = '/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__9__20e6fe91.png';
const iconMemberships = '/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc_6f7c2488.png';
const iconSettings = '/assets/aistudio/Gemini_Generated_Image_h0u8e6h0u8e6h0u8_6ef59c98.png';

export const brandAssets = {
  robot,
  logoSymbol,
  ticketFormat,
  membershipCard,
  calendar,
  menuCover,
  menuQr,
  loginSceneDark,
  loginSceneLight,
  chatIcon: iconChat,
  chatAr: iconChat,
  chatEn: iconChat,
};

export const shortcutAssets = {
  dashboard: { ar: dashboardAr, en: dashboardEn },
  kids: { ar: iconKids, en: iconKids },
  cafe: { ar: iconCafe, en: iconCafe },
  menu: { ar: iconMenu, en: iconMenu },
  pricing: { ar: iconPricing, en: iconPricing },
  memberships: { ar: iconMemberships, en: iconMemberships },
  shifts: { ar: iconShifts, en: iconShifts },
  inventory: { ar: iconInventory, en: iconInventory },
  reports: { ar: iconReports, en: iconReports },
  audit: { ar: iconReports, en: iconReports },
  team: { ar: iconTeam, en: iconTeam },
  messages: { ar: iconChat, en: iconChat },
  settings: { ar: iconSettings, en: iconSettings },
};

const menuPhotoAssets = {
  espresso,
  hotDrinks,
  icedCoffee,
  frappe,
  milkshakes,
  mojito,
  icecream,
  waffle,
  pancakes,
  cheesecake,
  popcorn,
  cottonCandy,
};

export function resolveMenuItemPhoto(item: { imageUrl?: string | null; name?: string; categoryName?: string; category?: string }): string | null {
  if (item.imageUrl) return item.imageUrl;
  const hay = `${item.name || ''} ${item.categoryName || item.category || ''}`.toLowerCase();
  if (/cotton\s*candy|غزل/.test(hay)) return menuPhotoAssets.cottonCandy;
  if (/popcorn|فشار/.test(hay)) return menuPhotoAssets.popcorn;
  if (/waffle|وافل/.test(hay)) return menuPhotoAssets.waffle;
  if (/pancake|pan\s*cake|بان\s*كيك/.test(hay)) return menuPhotoAssets.pancakes;
  if (/cheese\s*cake|cheesecake|sebastian|san\s*sebastian|تشيز|سان\s*سيب/.test(hay)) return menuPhotoAssets.cheesecake;
  if (/ice\s*cream|gelato|scoop|أيس\s*كريم|ايس\s*كريم/.test(hay)) return menuPhotoAssets.icecream;
  if (/mojito|soda|boba|smoothie|fresh\s*juice|soft\s*drink|موهيتو|عصير/.test(hay)) return menuPhotoAssets.mojito;
  if (/milk\s*shake|milkshake|ميلك\s*شيك/.test(hay)) return menuPhotoAssets.milkshakes;
  if (/frappe|frappuccino|فرابيه/.test(hay)) return menuPhotoAssets.frappe;
  if (/iced|ice\s*coffee|cold\s*brew|spanish|matcha|ايس/.test(hay)) return menuPhotoAssets.icedCoffee;
  if (/espresso|cappuccino|latte|macchiato|mocha|americano|flat\s*white|turkish|french|قهوة|اسبريسو|لاتيه|كابتشينو/.test(hay)) return menuPhotoAssets.espresso;
  if (/tea|chocolate|cocoa|sahlab|hot|شاي|هوت|مشروب\s*ساخن/.test(hay)) return menuPhotoAssets.hotDrinks;
  return brandAssets.menuCover;
}
