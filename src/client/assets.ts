// Static Vite URL imports and direct public asset paths ensure identical URLs across SSR and client hydration.
import robot from "../images/Robot.png?url";
import introLogoSymbol from "../images/Logo symbol.PNG?url";
const logoSymbol = "/assets/playpause-app-icon.webp";
import ticketFormat from "../images/ticket-format.webp?url";
import membershipCard from "../images/membership-card.webp?url";
import calendar from "../images/calendar.png?url";
import menuCover from "../images/menu-cover.webp?url";
import menuQr from "../images/menu-qr-code.webp?url";
import loginSceneDark from "../images/login-hero-dark.webp?url";
import loginSceneLight from "../images/login-hero-light.webp?url";

import espresso from "../images/menu-espresso.webp?url";
import hotDrinks from "../images/menu-hot-drinks.webp?url";
import icedCoffee from "../images/menu-iced-coffee.webp?url";
import frappe from "../images/menu-frappe.webp?url";
import milkshakes from "../images/menu-milkshakes.webp?url";
import mojito from "../images/menu-mojito.webp?url";
import icecream from "../images/menu-icecream.webp?url";
import waffle from "../images/menu-waffle.webp?url";
import pancakes from "../images/menu-pancakes.webp?url";
import cheesecake from "../images/menu-cheesecake.webp?url";
import popcorn from "../images/menu-popcorn.webp?url";
import cottonCandy from "../images/menu-cotton-candy.webp?url";

// Custom transparent-background artwork assets isolated from the approved PLAYPAUSE visual references.
const navKidsArtwork = "/assets/nav-kids-transparent.png";
const navMenuArtwork = "/assets/nav-menu-transparent.png";
const navDashboardArtwork = "/assets/nav-dashboard-transparent.png";
const navAuditArtwork = "/assets/nav-audit-transparent.png";

export const cafeFloorPlanImage = "/assets/cafe-floorplan-hd.webp";

const iconPricing = "/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__1__1f82a625.png";
const iconTeam = "/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__3__4486302c.png";
const iconChat = "/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__4__3e44e84b.png";
const iconReports = "/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__5__ea5a186f.png";
const iconCafe = "/assets/aistudio/759008ED-AF47-4E81-8EBE-2D2C88B86800_364ecced.png";
const drSollyAvatar = "/assets/aistudio/0061822C-2065-4466-AEEE-1096F61A3731_3c34779f.png";
const iconShifts = "/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__8__e3a01dfd.png";
const iconInventory = "/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc__9__20e6fe91.png";
const iconMemberships = "/assets/aistudio/Gemini_Generated_Image_gclczwgclczwgclc_6f7c2488.png";
const iconSettings = "/assets/aistudio/Gemini_Generated_Image_h0u8e6h0u8e6h0u8_6ef59c98.png";

export const brandAssets = {
  robot,
  drSollyAvatar,
  cafeIcon: iconCafe,
  logoSymbol,
  introLogoSymbol,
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
  dashboard: { ar: navDashboardArtwork, en: navDashboardArtwork },
  kids: { ar: navKidsArtwork, en: navKidsArtwork },
  cafe: { ar: iconCafe, en: iconCafe },
  menu: { ar: navMenuArtwork, en: navMenuArtwork },
  pricing: { ar: iconPricing, en: iconPricing },
  memberships: { ar: iconMemberships, en: iconMemberships },
  shifts: { ar: iconShifts, en: iconShifts },
  inventory: { ar: iconInventory, en: iconInventory },
  reports: { ar: iconReports, en: iconReports },
  audit: { ar: navAuditArtwork, en: navAuditArtwork },
  team: { ar: iconTeam, en: iconTeam },
  messages: { ar: iconChat, en: iconChat },
  settings: { ar: iconSettings, en: iconSettings },
};

export const menuPhotoAssets = {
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

const PADDED_MENU_PATTERN =
  /menu-(?:espresso|hot-drinks|iced-coffee|frappe|milkshakes|mojito|icecream|waffle|pancakes|cheesecake|popcorn|cotton-candy)/i;

export function isPaddedMenuPhoto(url: string | null | undefined): boolean {
  return Boolean(url && PADDED_MENU_PATTERN.test(url));
}

export function resolveMenuItemPhoto(item: {
  imageUrl?: string | null;
  name?: string;
  nameAr?: string | null;
  categoryName?: string;
  category?: string;
}): string | null {
  if (item.imageUrl) return item.imageUrl;
  const hay =
    `${item.name || ""} ${item.nameAr || ""} ${item.categoryName || item.category || ""}`.toLowerCase();
  if (/cotton\s*candy|candy|candies|marshmallow|غزل|حلوى\s*الاطفال/.test(hay))
    return menuPhotoAssets.cottonCandy;
  if (/popcorn|snack|savory|فشار|سناكس|مقرمشات/.test(hay)) return menuPhotoAssets.popcorn;
  if (/waffle|وافل/.test(hay)) return menuPhotoAssets.waffle;
  if (/pancake|pan\s*cake|crepe|بان\s*كيك|بانكيك|كريب/.test(hay)) return menuPhotoAssets.pancakes;
  if (
    /cheese\s*cake|cheesecake|sebastian|san\s*sebastian|cake|brownie|croissant|pastry|cookies|muffin|dessert|حلويات|تشيز|سان\s*سيب|كيك|براوني|كرواسون|باتيه|كوكيز/.test(
      hay,
    )
  )
    return menuPhotoAssets.cheesecake;
  if (/ice\s*cream|gelato|scoop|sundae|أيس\s*كريم|ايس\s*كريم|جيلاتو/.test(hay))
    return menuPhotoAssets.icecream;
  if (/frapp[eé]|frappuccino|blender|فرابيه|فرابتشينو/.test(hay)) return menuPhotoAssets.frappe;
  if (/milk\s*shake|milkshake|shake|ميلك\s*شيك/.test(hay)) return menuPhotoAssets.milkshakes;
  if (
    /mojito|sparkling|bubble|soda|boba|smoothie|fresh\s*juice|orange|mango|strawberry|lemon|guava|juice|soft\s*drink|water|cola|sprite|fanta|cold\s*drink|موهيتو|صودا|سموزي|عصير|مانجو|برتقال|فراولة|ليمون|جوافة|مشروب\s*بارد|مياه/.test(
      hay,
    )
  )
    return menuPhotoAssets.mojito;
  if (
    /iced|ice\s*coffee|cold\s*brew|iced\s*latte|iced\s*mocha|iced\s*matcha|spanish\s*latte|ايس|مثلج|باردة/.test(
      hay,
    )
  )
    return menuPhotoAssets.icedCoffee;
  if (
    /hot\s*drink|tea|chocolate|cocoa|sahlab|cider|herbal|mint\s*tea|hot\s*matcha|شاي|هوت|سحلب|مشروب\s*ساخن|ساخنة/.test(
      hay,
    )
  )
    return menuPhotoAssets.hotDrinks;
  if (
    /espresso|cappuccino|latte|cortado|macchiato|mocha|americano|flat\s*white|turkish|french|coffee|signature|matcha|قهوة|اسبريسو|إسبريسو|لاتيه|كابتشينو|موكا|ماتشا|تركي|فرنساوي/.test(
      hay,
    )
  )
    return menuPhotoAssets.espresso;
  return menuPhotoAssets.espresso;
}

export function resolveCategoryPhoto(
  category: { name?: string; nameAr?: string | null; imageUrl?: string | null },
  itemsInCategory: Array<{ imageUrl?: string | null; name?: string; nameAr?: string | null }> = [],
): string {
  if (category.imageUrl) return category.imageUrl;
  const customImage = itemsInCategory.find((x) => Boolean(x.imageUrl))?.imageUrl;
  if (customImage) return customImage;
  const label = `${category.name || ""} ${category.nameAr || ""}`.trim();
  return (
    resolveMenuItemPhoto({
      name: label,
      categoryName: label,
    }) || menuPhotoAssets.espresso
  );
}
