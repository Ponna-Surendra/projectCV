import React, { useEffect, useMemo, useState } from 'react';
import { X, Pencil, Trash2, Loader2 } from 'lucide-react';
import FieldInput from './FieldInput.jsx';
import { sfApi } from '../api.js';

function formatDisplayValue(value, fieldMeta) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (fieldMeta?.type === 'currency' && !Number.isNaN(Number(value))) {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(Number(value));
  }
  if (fieldMeta?.type === 'datetime') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString();
  }
  return String(value);
}

export default function RecordModal({
  mode, // 'view' | 'create' | 'edit' | 'delete'
  objectName,
  record,
  allFields,
  selectedFields,
  onClose,
  onSwitchToEdit,
  onSuccess,
}) {
  const [formValues, setFormValues] = useState({});
  const [fullRecord, setFullRecord] = useState(record || null);
  const [loadingRecord, setLoadingRecord] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const fieldMap = useMemo(() => new Map(allFields.map((f) => [f.name, f])), [allFields]);

  // Fields shown in Create/Edit: selected fields that are editable + mandatory Salesforce required fields
  const editableFields = useMemo(() => {
    if (mode !== 'create' && mode !== 'edit') return [];

    const propKey = mode === 'create' ? 'createable' : 'updateable';
    const result = [];
    const seen = new Set();

    for (const name of selectedFields) {
      const meta = fieldMap.get(name);
      if (meta && meta[propKey]) {
        result.push(meta);
        seen.add(name);
      }
    }

    if (mode === 'create') {
      for (const meta of allFields) {
        if (meta.requiredForCreate && !seen.has(meta.name)) {
          result.push(meta);
          seen.add(meta.name);
        }
      }
    }

    return result;
  }, [allFields, fieldMap, mode, selectedFields]);

  useEffect(() => {
    setError('');

    if (mode === 'create') {
      const initial = {};
      for (const f of editableFields) {
        initial[f.name] = f.type === 'boolean' ? false : '';
      }
      setFormValues(initial);
      return;
    }

    if ((mode === 'view' || mode === 'edit') && record?.Id) {
      setFullRecord(record);
      setLoadingRecord(true);
      sfApi
        .getRecord(objectName, record.Id)
        .then((res) => {
          const fetched = res.record || record;
          setFullRecord(fetched);
          if (mode === 'edit') {
            const initial = {};
            for (const f of editableFields) {
              initial[f.name] = fetched[f.name] ?? (f.type === 'boolean' ? false : '');
            }
            setFormValues(initial);
          }
        })
        .catch((err) => {
          setError(err.message || 'Failed to load record details');
        })
        .finally(() => setLoadingRecord(false));
    }
  }, [mode, objectName, record?.Id]);

  const handleFieldChange = (name, val) => {
    setFormValues((prev) => ({ ...prev, [name]: val }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      if (mode === 'create') {
        const res = await sfApi.createRecord(objectName, formValues);
        onSuccess('create', res.record);
      } else if (mode === 'edit') {
        const res = await sfApi.updateRecord(objectName, record.Id, formValues);
        onSuccess('edit', res.record);
      }
    } catch (err) {
      setError(err.message || 'Operation failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    setError('');
    setSubmitting(true);
    try {
      await sfApi.deleteRecord(objectName, record.Id);
      onSuccess('delete', record);
    } catch (err) {
      setError(err.message || 'Failed to delete record');
    } finally {
      setSubmitting(false);
    }
  };

  const titleByMode = {
    view: `${objectName} Details`,
    create: `Create New ${objectName}`,
    edit: `Edit ${objectName}`,
    delete: `Delete ${objectName}`,
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-header">
          <div>
            <h2>{titleByMode[mode]}</h2>
            {record?.Id && <p className="muted-sm mono">ID: {record.Id}</p>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        {mode === 'view' && (
          <div className="modal-body">
            {loadingRecord ? (
              <div className="center-spinner">
                <Loader2 className="spin" size={22} />
                <span>Loading record...</span>
              </div>
            ) : (
              <div className="detail-grid">
                {selectedFields.map((name) => {
                  const meta = fieldMap.get(name);
                  return (
                    <div key={name} className="detail-item">
                      <span className="detail-label">{meta?.label || name}</span>
                      <span className="detail-value">
                        {formatDisplayValue(fullRecord?.[name], meta)}
                      </span>
                    </div>
                  );
                })}
                <div className="detail-item">
                  <span className="detail-label">Created Date</span>
                  <span className="detail-value">
                    {formatDisplayValue(fullRecord?.CreatedDate, { type: 'datetime' })}
                  </span>
                </div>
                <div className="detail-item">
                  <span className="detail-label">Last Modified Date</span>
                  <span className="detail-value">
                    {formatDisplayValue(fullRecord?.LastModifiedDate, { type: 'datetime' })}
                  </span>
                </div>
              </div>
            )}

            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Close
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onSwitchToEdit(fullRecord || record)}
              >
                <Pencil size={15} />
                Edit Record
              </button>
            </div>
          </div>
        )}

        {(mode === 'create' || mode === 'edit') && (
          <form onSubmit={handleSubmit} className="modal-body">
            {loadingRecord ? (
              <div className="center-spinner">
                <Loader2 className="spin" size={22} />
                <span>Loading fields...</span>
              </div>
            ) : editableFields.length === 0 ? (
              <p className="muted-sm">No editable fields available for the current selection.</p>
            ) : (
              <div className="form-grid">
                {editableFields.map((field) => (
                  <div key={field.name} className="form-field">
                    <label className="form-label">
                      {field.label}
                      {field.requiredForCreate && mode === 'create' && (
                        <span className="required-star">*</span>
                      )}
                      <small className="field-api-tag">{field.name}</small>
                    </label>
                    <FieldInput
                      field={field}
                      value={formValues[field.name]}
                      onChange={handleFieldChange}
                      disabled={submitting}
                    />
                  </div>
                ))}
              </div>
            )}

            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting || loadingRecord}>
                {submitting && <Loader2 className="spin" size={15} />}
                {mode === 'create' ? `Create ${objectName}` : 'Save Changes'}
              </button>
            </div>
          </form>
        )}

        {mode === 'delete' && (
          <div className="modal-body">
            <p className="delete-warning">
              Are you sure you want to permanently delete this <strong>{objectName}</strong> record?
            </p>
            <div className="delete-target-box">
              <div>
                <strong>{record?.Name || record?.Subject || record?.CaseNumber || record?.LastName || 'Record'}</strong>
              </div>
              <div className="muted-sm mono">{record?.Id}</div>
            </div>

            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
                Cancel
              </button>
              <button type="button" className="btn btn-danger" onClick={handleDelete} disabled={submitting}>
                {submitting ? <Loader2 className="spin" size={15} /> : <Trash2 size={15} />}
                Delete Record
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
