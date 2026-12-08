import React, { useEffect, useRef, useState } from 'react';
import {
  Briefcase,
  Building2,
  ChevronDown,
  Home,
  LifeBuoy,
  Target,
  Users,
} from 'lucide-react';

export const OBJECT_NAV_ITEMS = [
  { key: 'Home', label: 'Home', icon: Home, color: '#0176d3', bg: '#e8f3fc' },
  { key: 'Lead', label: 'Lead', icon: Target, color: '#ea580c', bg: '#ffedd5' },
  { key: 'Account', label: 'Account', icon: Building2, color: '#4f46e5', bg: '#e0e7ff' },
  { key: 'Contact', label: 'Contact', icon: Users, color: '#7c3aed', bg: '#ede9fe' },
  { key: 'Opportunity', label: 'Opportunity', icon: Briefcase, color: '#059669', bg: '#d1fae5' },
  { key: 'Case', label: 'Case', icon: LifeBuoy, color: '#db2777', bg: '#fce7f3' },
];

export default function ObjectDropdown({ value, onChange, disabled }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  const selectedItem =
    OBJECT_NAV_ITEMS.find((item) => item.key === value) || OBJECT_NAV_ITEMS[0];
  const SelectedIcon = selectedItem.icon;

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  return (
    <div className="obj-dropdown" ref={wrapRef}>
      <button
        type="button"
        className="obj-dropdown-trigger"
        onClick={() => !disabled && setOpen((prev) => !prev)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span
          className="obj-icon-badge"
          style={{ color: selectedItem.color, backgroundColor: selectedItem.bg }}
        >
          <SelectedIcon size={15} />
        </span>
        <span className="obj-dropdown-label">{selectedItem.label}</span>
        <ChevronDown size={16} className={`obj-chevron ${open ? 'is-open' : ''}`} />
      </button>

      {open && (
        <ul className="obj-dropdown-menu" role="listbox" aria-label="Select view or object">
          {OBJECT_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = item.key === value;
            return (
              <li key={item.key}>
                <button
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  className={`obj-dropdown-option ${isActive ? 'is-active' : ''}`}
                  onClick={() => {
                    onChange(item.key);
                    setOpen(false);
                  }}
                >
                  <span
                    className="obj-icon-badge"
                    style={{ color: item.color, backgroundColor: item.bg }}
                  >
                    <Icon size={15} />
                  </span>
                  <span>{item.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
