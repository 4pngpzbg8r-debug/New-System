import { useState } from "react";
import { Download, Share, Smartphone, WifiOff, X } from "lucide-react";
import { useOnlineStatus, usePWAInstall } from "./usePWAInstall.js";
import type { Language } from "./i18n.js";

interface PWAInstallButtonProps {
  lang: Language;
  variant?: "topbar" | "login";
}

export function PWAInstallButton({ lang, variant = "topbar" }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isSafariMac, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [installing, setInstalling] = useState(false);

  // Hide automatically when already running as an installed standalone application
  if (isInstalled) return null;

  const isAr = lang === "ar";
  const label = isAr ? "تثبيت التطبيق" : "Install App";

  const handleClick = async () => {
    if (isInstallable) {
      setInstalling(true);
      try {
        await install();
      } finally {
        setInstalling(false);
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        className={variant === "login" ? "pp-pwa-install-btn is-login" : "pp-pwa-install-btn"}
        onClick={() => void handleClick()}
        disabled={installing}
        title={label}
        aria-label={label}
      >
        <Download size={14} />
        <span>{label}</span>
      </button>

      {showGuide ? (
        <div
          className="pp-pwa-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pp-pwa-guide-title"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="pp-pwa-modal-card"
            dir={isAr ? "rtl" : "ltr"}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="pp-pwa-modal-close"
              aria-label={isAr ? "إغلاق" : "Close"}
              onClick={() => setShowGuide(false)}
            >
              <X size={16} />
            </button>

            <div className="pp-pwa-modal-brand">
              <img
                src="/pwa-192x192.png"
                alt="PLAYPAUSE System"
                className="pp-pwa-modal-icon"
                width={64}
                height={64}
              />
              <div>
                <h3 id="pp-pwa-guide-title">
                  {isAr ? "تثبيت PLAYPAUSE كتطبيق مستقل" : "Install PLAYPAUSE as an App"}
                </h3>
                <p>
                  {isAr
                    ? "افتح النظام مباشرة من الشاشة الرئيسية بدون شريط المتصفح."
                    : "Launch directly from your home screen or desktop as a standalone app."}
                </p>
              </div>
            </div>

            {isIOS ? (
              <ol className="pp-pwa-steps">
                <li>
                  <Share size={15} />
                  <span>
                    {isAr
                      ? "اضغط على زر المشاركة (Share) أسفل أو أعلى متصفح Safari."
                      : "Tap the Share button in Safari's toolbar."}
                  </span>
                </li>
                <li>
                  <Smartphone size={15} />
                  <span>
                    {isAr
                      ? "اختر «إضافة إلى الشاشة الرئيسية» (Add to Home Screen) ثم اضغط «إضافة»."
                      : "Scroll down, tap Add to Home Screen, then tap Add."}
                  </span>
                </li>
              </ol>
            ) : isSafariMac ? (
              <ol className="pp-pwa-steps">
                <li>
                  <Share size={15} />
                  <span>
                    {isAr
                      ? "من شريط Safari بالأعلى اختر قائمة File ثم Add to Dock."
                      : "In Safari's menu bar, click File → Add to Dock."}
                  </span>
                </li>
                <li>
                  <Smartphone size={15} />
                  <span>
                    {isAr
                      ? "سيظهر تطبيق PLAYPAUSE System مباشرة بأيقونته على جهازك."
                      : "PLAYPAUSE System will appear in your Dock as a standalone app."}
                  </span>
                </li>
              </ol>
            ) : (
              <ol className="pp-pwa-steps">
                <li>
                  <Download size={15} />
                  <span>
                    {isAr
                      ? "افتح قائمة المتصفح (⋮) أو اضغط أيقونة التثبيت في شريط العنوان."
                      : "Click the Install icon in your browser's address bar or open the browser menu (⋮)."}
                  </span>
                </li>
                <li>
                  <Smartphone size={15} />
                  <span>
                    {isAr
                      ? "اختر «تثبيت PLAYPAUSE System» أو «إضافة إلى الشاشة الرئيسية»."
                      : "Choose Install PLAYPAUSE System or Add to Home Screen."}
                  </span>
                </li>
              </ol>
            )}

            <button
              type="button"
              className="btn btn-primary pp-pwa-modal-done"
              onClick={() => setShowGuide(false)}
            >
              {isAr ? "حسناً" : "Got it"}
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

export function OfflineIndicator({ lang }: { lang: Language }) {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="pp-offline-banner" role="status" aria-live="polite">
      <WifiOff size={14} />
      <span>
        {lang === "ar"
          ? "وضع عدم الاتصال — يتم استخدام البيانات المخزنة مؤقتاً"
          : "Offline Mode — Cached app shell is active"}
      </span>
    </div>
  );
}
