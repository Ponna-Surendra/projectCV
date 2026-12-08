import React, { useMemo, useState } from 'react';
import { SlidersHorizontal, RotateCcw, Check } from 'lucide-react';

const MIN_FIELDS = 5;
const MAX_FIELDS = 10;

export default function FieldSelector({
  allFields,
  selectedFields,
  defaultFields,
  onApply,
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(selectedFields);
  const [search, setSearch] = useState('');

  const handleToggleOpen = () => {
    if (!open) {
      setDraft(selectedFields);
      setSearch('');
    }
    setOpen((prev) => !prev);
  };

  const filteredFields = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allFields;
    return allFields.filter(
      (f) => f.label.toLowerCase().includes(q) || f.name.toLowerCase().includes(q)
    );
  }, [allFields, search]);

  const toggleField = (name) => {
    setDraft((prev) => {
      if (prev.includes(name)) {
        if (prev.length <= MIN_FIELDS) return prev;
        return prev.filter((item) => item !== name);
      }
      if (prev.length >= MAX_FIELDS) return prev;
      return [...prev, name];
    });
  };

  const handleReset = () => {
    setDraft(defaultFields);
  };

  const handleSave = () => {
    if (draft.length < MIN_FIELDS || draft.length > MAX_FIELDS) return;
    onApply(draft);
    setOpen(false);
  };

  const isValidCount = draft.length >= MIN_FIELDS && draft.length <= MAX_FIELDS;

  return (
    <div className="field-selector-wrap">
      <button type="button" className="btn btn-secondary" onClick={handleToggleOpen}>
        <SlidersHorizontal size={16} />
        <span>Fields ({selectedFields.length}/10)</span>
      </button>

      {open && (
        <div className="field-popover" role="dialog" aria-label="Select object fields">
          <div className="field-popover-header">
            <div>
              <strong>Displayed Fields</strong>
              <p className="muted-sm">Choose between {MIN_FIELDS} and {MAX_FIELDS} fields</p>
            </div>
            <span className={`pill ${isValidCount ? 'pill-info' : 'pill-warn'}`}>
              {draft.length} / {MAX_FIELDS}
            </span>
          </div>

          <input
            type="text"
            className="input input-sm"
            placeholder="Search fields by name or label..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <div className="field-checklist">
            {filteredFields.map((field) => {
              const checked = draft.includes(field.name);
              const disabled =
                (!checked && draft.length >= MAX_FIELDS) ||
                (checked && draft.length <= MIN_FIELDS);

              return (
                <label
                  key={field.name}
                  className={`field-check-item ${disabled ? 'is-disabled' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => toggleField(field.name)}
                  />
                  <div className="field-check-text">
                    <span>{field.label}</span>
                    <small>{field.name} · {field.type}</small>
                  </div>
                </label>
              );
            })}
          </div>

          <div className="field-popover-footer">
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleReset}>
              <RotateCcw size={14} />
              Reset
            </button>
            <div className="row-gap">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!isValidCount}
                onClick={handleSave}
              >
                <Check size={14} />
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
