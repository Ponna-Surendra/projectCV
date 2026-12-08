import React, { useEffect, useRef, useState } from 'react';
import { Eye, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';

export default function RowActionMenu({
  onView,
  onEdit,
  onDelete,
  canEdit = true,
  canDelete = true,
}) {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const closeOnOutside = (e) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target) &&
        btnRef.current &&
        !btnRef.current.contains(e.target)
      ) {
        setOpen(false);
      }
    };
    const closeOnScrollOrEsc = (e) => {
      if (e.type === 'keydown' && e.key !== 'Escape') return;
      setOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutside);
    document.addEventListener('keydown', closeOnScrollOrEsc);
    window.addEventListener('scroll', closeOnScrollOrEsc, true);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside);
      document.removeEventListener('keydown', closeOnScrollOrEsc);
      window.removeEventListener('scroll', closeOnScrollOrEsc, true);
    };
  }, [open]);

  const handleToggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = btnRef.current?.getBoundingClientRect();
    if (rect) {
      const menuHeight = 128;
      const openUpward = rect.bottom + menuHeight > window.innerHeight - 16;
      setMenuPos({
        top: openUpward ? rect.top - menuHeight - 6 : rect.bottom + 6,
        left: Math.max(12, rect.right - 148),
      });
    }
    setOpen(true);
  };

  return (
    <div className="row-menu-wrap">
      <button
        type="button"
        className="btn-icon-action"
        onClick={onView}
        title="View record"
        aria-label="View record"
      >
        <Eye size={15} />
      </button>

      <button
        ref={btnRef}
        type="button"
        className={`btn-icon-action ${open ? 'is-open' : ''}`}
        onClick={handleToggle}
        title="More actions"
        aria-label="Record actions"
        aria-expanded={open}
      >
        <MoreHorizontal size={16} />
      </button>

      {open && (
        <div
          ref={menuRef}
          className="row-dropdown-menu"
          style={{ top: `${menuPos.top}px`, left: `${menuPos.left}px` }}
          role="menu"
        >
          <button
            type="button"
            className="row-dropdown-item"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onView();
            }}
          >
            <Eye size={14} />
            <span>View</span>
          </button>

          <button
            type="button"
            className="row-dropdown-item"
            role="menuitem"
            disabled={!canEdit}
            onClick={() => {
              setOpen(false);
              onEdit();
            }}
          >
            <Pencil size={14} />
            <span>Edit</span>
          </button>

          <button
            type="button"
            className="row-dropdown-item is-danger"
            role="menuitem"
            disabled={!canDelete}
            onClick={() => {
              setOpen(false);
              onDelete();
            }}
          >
            <Trash2 size={14} />
            <span>Delete</span>
          </button>
        </div>
      )}
    </div>
  );
}
