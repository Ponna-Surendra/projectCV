import React from 'react';

function toInputDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function FieldInput({ field, value, onChange, disabled }) {
  const isRequired = field.requiredForCreate;

  if (field.type === 'boolean') {
    return (
      <label className="checkbox-field">
        <input
          type="checkbox"
          checked={Boolean(value)}
          disabled={disabled}
          onChange={(e) => onChange(field.name, e.target.checked)}
        />
        <span>{Boolean(value) ? 'True' : 'False'}</span>
      </label>
    );
  }

  if (field.type === 'picklist' && field.picklistValues?.length > 0) {
    return (
      <select
        className="input"
        value={value ?? ''}
        required={isRequired}
        disabled={disabled}
        onChange={(e) => onChange(field.name, e.target.value)}
      >
        <option value="">-- Select {field.label} --</option>
        {field.picklistValues.map((pv) => (
          <option key={pv.value} value={pv.value}>
            {pv.label}
          </option>
        ))}
      </select>
    );
  }

  if (field.type === 'textarea') {
    return (
      <textarea
        className="input textarea"
        rows={3}
        value={value ?? ''}
        required={isRequired}
        disabled={disabled}
        onChange={(e) => onChange(field.name, e.target.value)}
        placeholder={`Enter ${field.label}`}
      />
    );
  }

  if (field.type === 'date') {
    return (
      <input
        type="date"
        className="input"
        value={value ? String(value).slice(0, 10) : ''}
        required={isRequired}
        disabled={disabled}
        onChange={(e) => onChange(field.name, e.target.value)}
      />
    );
  }

  if (field.type === 'datetime') {
    return (
      <input
        type="datetime-local"
        className="input"
        value={toInputDateTime(value)}
        required={isRequired}
        disabled={disabled}
        onChange={(e) => {
          const val = e.target.value;
          onChange(field.name, val ? new Date(val).toISOString() : '');
        }}
      />
    );
  }

  if (['int', 'double', 'currency', 'percent'].includes(field.type)) {
    return (
      <input
        type="number"
        step={field.type === 'int' ? '1' : 'any'}
        className="input"
        value={value ?? ''}
        required={isRequired}
        disabled={disabled}
        onChange={(e) => onChange(field.name, e.target.value)}
        placeholder={`Enter ${field.label}`}
      />
    );
  }

  const inputType =
    field.type === 'email'
      ? 'email'
      : field.type === 'url'
      ? 'url'
      : field.type === 'phone'
      ? 'tel'
      : 'text';

  return (
    <input
      type={inputType}
      className="input"
      value={value ?? ''}
      required={isRequired}
      disabled={disabled}
      onChange={(e) => onChange(field.name, e.target.value)}
      placeholder={
        field.type === 'reference' && field.referenceTo?.length
          ? `${field.referenceTo.join('/')} Record ID`
          : `Enter ${field.label}`
      }
    />
  );
}
