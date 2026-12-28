import { memo, useEffect, useRef, useState } from 'react';
import { X, FileUp, FilePlus2, AlertCircle, FileText, Plus } from 'lucide-react';
import { stripPdfExtension } from '../persistence.js';

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

const CreateProjectModal = memo(function CreateProjectModal({
  isOpen,
  initialFile = null,
  onClose,
  onCreate,
}) {
  const [name, setName] = useState('');
  const [mode, setMode] = useState('pdf'); // 'pdf' | 'blank'
  const [selectedFile, setSelectedFile] = useState(null);
  const [error, setError] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [nameTouched, setNameTouched] = useState(false);

  const nameInputRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setSubmitting(false);
    setIsDragging(false);

    if (initialFile) {
      setMode('pdf');
      setSelectedFile(initialFile);
      setName(stripPdfExtension(initialFile.name));
      setNameTouched(false);
    } else {
      setMode('pdf');
      setSelectedFile(null);
      setName('');
      setNameTouched(false);
    }

    const timer = setTimeout(() => {
      nameInputRef.current?.focus();
    }, 30);

    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, initialFile, onClose]);

  if (!isOpen) return null;

  const pickFile = (file) => {
    if (!file) return;
    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      setError('Please select a valid PDF file (.pdf).');
      return;
    }
    setError('');
    setMode('pdf');
    setSelectedFile(file);
    if (!nameTouched || !name.trim()) {
      setName(stripPdfExtension(file.name));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Enter a name for your project.');
      nameInputRef.current?.focus();
      return;
    }

    if (mode === 'pdf' && !selectedFile) {
      setError('Upload a PDF file or switch to Blank Document.');
      return;
    }

    setSubmitting(true);
    try {
      await onCreate({
        name: trimmedName,
        mode,
        file: mode === 'pdf' ? selectedFile : null,
      });
      onClose();
    } catch (err) {
      setError(err?.message || 'Could not create project. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="auth-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-project-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="auth-card create-project-card">
        <button
          type="button"
          className="auth-close-btn"
          onClick={onClose}
          disabled={submitting}
          aria-label="Close dialog"
        >
          <X size={16} />
        </button>

        <h2 id="create-project-title" className="auth-title">
          Create New Project
        </h2>
        <p className="auth-sub">
          Name your project and start from an uploaded PDF or a blank sheet.
        </p>

        {error && (
          <div className="auth-alert error" role="alert">
            <AlertCircle size={14} />
            <span>{error}</span>
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          <label className="auth-field">
            <span>Project name</span>
            <input
              ref={nameInputRef}
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameTouched(true);
              }}
              placeholder={mode === 'blank' ? 'e.g. Meeting Notes' : 'e.g. Contract Draft'}
              maxLength={80}
              disabled={submitting}
              required
            />
          </label>

          <div className="source-picker" role="radiogroup" aria-label="Starting document">
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'pdf'}
              className={`source-option ${mode === 'pdf' ? 'active' : ''}`}
              onClick={() => {
                setMode('pdf');
                setError('');
              }}
              disabled={submitting}
            >
              <FileUp size={17} />
              <div className="source-option-text">
                <strong>Upload PDF</strong>
                <span>Import an existing file</span>
              </div>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={mode === 'blank'}
              className={`source-option ${mode === 'blank' ? 'active' : ''}`}
              onClick={() => {
                setMode('blank');
                setError('');
              }}
              disabled={submitting}
            >
              <FilePlus2 size={17} />
              <div className="source-option-text">
                <strong>Blank Document</strong>
                <span>Start with an empty A4 page</span>
              </div>
            </button>
          </div>

          {mode === 'pdf' && (
            <div
              className={`modal-dropzone ${isDragging ? 'drag-over' : ''} ${selectedFile ? 'has-file' : ''}`}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDragging(true);
              }}
              onDragLeave={(e) => {
                e.stopPropagation();
                setIsDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDragging(false);
                const f = e.dataTransfer?.files?.[0];
                if (f) pickFile(f);
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) pickFile(f);
                  e.target.value = '';
                }}
              />
              {selectedFile ? (
                <div className="dropzone-file-row">
                  <div className="dropzone-file-icon">
                    <FileText size={18} />
                  </div>
                  <div className="dropzone-file-meta">
                    <span className="dropzone-file-name" title={selectedFile.name}>
                      {selectedFile.name}
                    </span>
                    <span className="dropzone-file-size">
                      {formatBytes(selectedFile.size)} · Click to replace
                    </span>
                  </div>
                </div>
              ) : (
                <div className="dropzone-empty">
                  <FileUp size={20} strokeWidth={1.8} />
                  <span>Click to browse or drop a PDF here</span>
                </div>
              )}
            </div>
          )}

          <div className="create-project-actions">
            <button
              type="button"
              className="ghost-btn"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="primary-btn"
              disabled={submitting || !name.trim() || (mode === 'pdf' && !selectedFile)}
            >
              <Plus size={15} strokeWidth={2.4} />
              <span>{submitting ? 'Creating…' : 'Create Project'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
});

export default CreateProjectModal;
