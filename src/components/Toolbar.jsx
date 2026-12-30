import { memo } from 'react';
import {
  MousePointer2,
  Type,
  ImagePlus,
  Eraser,
  PenTool,
  Undo2,
  Redo2,
  FolderOpen,
  Download,
  Feather,
  Pin,
  PinOff,
  LogIn,
  LogOut,
  LayoutGrid,
  Check,
  AlertCircle,
} from 'lucide-react';

const TOOLS = [
  { id: 'select', label: 'Select', key: 'V', icon: MousePointer2 },
  { id: 'text', label: 'Text', key: 'T', icon: Type },
  { id: 'pen', label: 'Pen', key: 'P', icon: PenTool },
  { id: 'cover', label: 'Cover', key: 'C', icon: Eraser },
];

const Toolbar = memo(function Toolbar({
  projectName,
  fileName,
  hasDoc,
  tool,
  onToolChange,
  onAddImageClick,
  onOpenClick,
  onGoHome,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onExport,
  isExporting,
  editCount,
  saveStatus = 'saved',
  isVisible = true,
  isPinned = false,
  onTogglePin,
  user = null,
  onSignInClick,
  onSignOutClick,
}) {
  const userLabel = user?.displayName || user?.email || '';
  const userInitial = userLabel ? userLabel[0].toUpperCase() : '';
  const displayName = projectName || fileName || 'Untitled';

  return (
    <header
      className={`toolbar ${hasDoc ? 'overlay' : ''} ${hasDoc && !isVisible ? 'hidden' : ''}`}
    >
      <div className="toolbar-left">
        {hasDoc ? (
          <button
            type="button"
            className="home-btn"
            onClick={onGoHome}
            title="Back to Project Hub"
            aria-label="Back to Project Hub"
          >
            <LayoutGrid size={15} strokeWidth={2.1} />
            <span>Dashboard</span>
          </button>
        ) : (
          <div className="brand" title="InkSheet PDF Editor">
            <span className="brand-mark">
              <Feather size={15} strokeWidth={2.2} />
            </span>
            <span className="brand-name">InkSheet</span>
          </div>
        )}

        {hasDoc && (
          <>
            <span className="toolbar-sep" />
            <span className="doc-name" title={fileName ? `${displayName} (${fileName})` : displayName}>
              {displayName}
            </span>
            {editCount > 0 && (
              <span className="edit-dot" title={`${editCount} item${editCount === 1 ? '' : 's'} added`}>
                {editCount}
              </span>
            )}
            <span
              className={`save-status ${saveStatus}`}
              title={
                saveStatus === 'saving'
                  ? 'Auto-saving changes…'
                  : saveStatus === 'error'
                    ? 'Local storage full — export PDF to disk'
                    : 'All changes auto-saved locally'
              }
            >
              {saveStatus === 'saving' && <span className="save-dot pulse" />}
              {saveStatus === 'saved' && <Check size={11} strokeWidth={2.6} />}
              {saveStatus === 'error' && <AlertCircle size={11} strokeWidth={2.4} />}
              <span>
                {saveStatus === 'saving'
                  ? 'Saving…'
                  : saveStatus === 'error'
                    ? 'Save failed'
                    : 'Saved'}
              </span>
            </span>
          </>
        )}
      </div>

      {hasDoc && (
        <nav className="tool-group" aria-label="Editing tools">
          {TOOLS.map(({ id, label, key, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`tool-btn ${tool === id ? 'active' : ''}`}
              onClick={() => onToolChange(id)}
              title={`${label} (${key})`}
            >
              <Icon size={15} strokeWidth={2} />
              <span>{label}</span>
            </button>
          ))}
          <button
            type="button"
            className="tool-btn"
            onClick={onAddImageClick}
            title="Insert image (I) — or press Ctrl+V anytime to paste"
          >
            <ImagePlus size={15} strokeWidth={2} />
            <span>Image</span>
          </button>
        </nav>
      )}

      <div className="toolbar-right">
        {hasDoc ? (
          <>
            <div className="icon-group">
              <button
                type="button"
                className={`icon-btn ${isPinned ? 'pinned' : ''}`}
                onClick={onTogglePin}
                title={isPinned ? 'Auto-hide toolbar while reading' : 'Keep toolbar visible'}
                aria-label={isPinned ? 'Auto-hide toolbar while reading' : 'Keep toolbar visible'}
              >
                {isPinned ? <Pin size={15} /> : <PinOff size={15} />}
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={onUndo}
                disabled={!canUndo}
                title="Undo (Ctrl+Z)"
                aria-label="Undo"
              >
                <Undo2 size={16} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={onRedo}
                disabled={!canRedo}
                title="Redo (Ctrl+Y)"
                aria-label="Redo"
              >
                <Redo2 size={16} />
              </button>
            </div>
            <button
              type="button"
              className="ghost-btn"
              onClick={onOpenClick}
              title="Create a new project from a PDF or blank document"
            >
              <FolderOpen size={15} />
              <span>New</span>
            </button>
            <button
              type="button"
              className="primary-btn"
              onClick={onExport}
              disabled={isExporting}
              title="Export edited PDF (Ctrl+S)"
            >
              <Download size={15} />
              <span>{isExporting ? 'Exporting…' : 'Save PDF'}</span>
            </button>
            {user ? (
              <button
                type="button"
                className="account-pill"
                onClick={onSignOutClick}
                title={`Signed in as ${user.email || userLabel} — click to sign out`}
                aria-label="Sign out"
              >
                <span className="account-avatar">{userInitial}</span>
                <LogOut size={13} />
              </button>
            ) : (
              <button
                type="button"
                className="ghost-btn"
                onClick={onSignInClick}
                title="Sign in with Firebase account"
              >
                <LogIn size={14} />
                <span>Sign In</span>
              </button>
            )}
          </>
        ) : (
          <>
            {user ? (
              <button
                type="button"
                className="account-pill"
                onClick={onSignOutClick}
                title={`Signed in as ${user.email || userLabel} — click to sign out`}
                aria-label="Sign out"
              >
                <span className="account-avatar">{userInitial}</span>
                <LogOut size={13} />
              </button>
            ) : (
              <button
                type="button"
                className="ghost-btn"
                onClick={onSignInClick}
                title="Sign in with Firebase account"
              >
                <LogIn size={14} />
                <span>Sign In</span>
              </button>
            )}
          </>
        )}
      </div>
    </header>
  );
});

export default Toolbar;
