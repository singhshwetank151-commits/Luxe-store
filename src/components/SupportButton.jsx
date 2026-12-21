import { useEffect, useRef, useState } from 'react';
import { Headphones, Mail, MessageCircle, Phone, X } from 'lucide-react';
import { trackJourneyEvent } from '../lib/analytics';

export function SupportButton({ hasMobileBottomBar = false }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const triggerRef = useRef(null);
  const closeBtnRef = useRef(null);
  const restoreFocusRef = useRef(false);

  useEffect(() => {
    if (!open) {
      if (restoreFocusRef.current) {
        restoreFocusRef.current = false;
        triggerRef.current?.focus();
      }
      return undefined;
    }

    closeBtnRef.current?.focus();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        restoreFocusRef.current = true;
        setOpen(false);
      }
    };

    const handlePointerDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        restoreFocusRef.current = false;
        setOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [open]);

  const handleCloseFromDialog = () => {
    restoreFocusRef.current = true;
    setOpen(false);
  };

  return (
    <div
      ref={wrapRef}
      className={`support-fab-wrap ${hasMobileBottomBar ? 'has-mobile-bottom-bar' : ''}`}
    >
      {open && (
        <div
          id="luxe-support-menu"
          className="support-popover"
          role="dialog"
          aria-label="Luxe Store Support Options"
        >
          <div className="support-popover-head">
            <span>Luxe Store Concierge</span>
            <button
              ref={closeBtnRef}
              type="button"
              className="support-popover-close"
              aria-label="Close support menu"
              onClick={handleCloseFromDialog}
            >
              <X size={14} strokeWidth={1.5} />
            </button>
          </div>
          <a
            href="https://wa.me/919194125878?text=Hi%20Luxe%20Store%20Support%2C%20I%20need%20help"
            target="_blank"
            rel="noopener noreferrer"
            className="support-popover-link"
            onClick={() =>
              trackJourneyEvent(
                'support_click',
                'WhatsApp Support',
                'support:whatsapp',
                { channel: 'whatsapp' },
                3000
              )
            }
          >
            <MessageCircle size={15} strokeWidth={1.5} />
            <span>WhatsApp Support</span>
          </a>
          <a
            href="mailto:store@luxestore.rz.pe"
            className="support-popover-link"
            onClick={() =>
              trackJourneyEvent(
                'support_click',
                'Email Support',
                'support:email',
                { channel: 'email' },
                3000
              )
            }
          >
            <Mail size={15} strokeWidth={1.5} />
            <span>store@luxestore.rz.pe</span>
          </a>
          <a
            href="tel:+919194125878"
            className="support-popover-link"
            onClick={() =>
              trackJourneyEvent(
                'support_click',
                'Phone Support',
                'support:phone',
                { channel: 'phone' },
                3000
              )
            }
          >
            <Phone size={15} strokeWidth={1.5} />
            <span>+91 91941 25878</span>
          </a>
        </div>
      )}

      <button
        ref={triggerRef}
        type="button"
        className={`support-fab-btn ${open ? 'is-open' : ''}`}
        aria-expanded={open}
        aria-controls="luxe-support-menu"
        aria-label="Support"
        onClick={() => setOpen((prev) => !prev)}
      >
        <Headphones size={16} strokeWidth={1.5} />
        <span>Support</span>
      </button>
    </div>
  );
}
