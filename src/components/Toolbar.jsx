import { memo } from 'react';
import {
  MousePointer2,
  Type,
  ImagePlus,
  Eraser,
  Undo2,
  Redo2,
  FolderOpen,
  Download,
  FilePlus2,
  Feather,
  Pin,
  PinOff,
  LogIn,
  LogOut,
} from 'lucide-react';

const TOOLS = [
  { id: 'select', label: 'Select', key: 'V', icon: MousePointer2 },
  { id: 'text', label: 'Text', key: 'T', icon: Type },
  { id: 'cover', label: 'Cover', key: 'C', icon: Eraser },
];

const Toolbar = memo(function Toolbar({
  fileName,
  hasDoc,
  tool,
  onToolChange,
  onAddImageClick,
  onOpenClick,
  onNewBlank,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onExport,
  isExporting,
  editCount,
  isVisible = true,
  isPinned = false,
  onTogglePin,
  user = null,
  onSignInClick,
  onSignOutClick,
}) {
  const userLabel = user?.displayName || user?.email || '';
  const userInitial = userLabel ? userLabel[0].toUpperCase() : '';
  return (
    <header
      className={`toolbar ${hasDoc ? 'overlay' : ''} ${hasDoc && !isVisible ? 'hidden' : ''}`}
    >
      <div className="toolbar-left">
        <div className="brand" title="InkSheet PDF Editor">
          <span className="brand-mark">
            <Feather size={15} strokeWidth={2.2} />
          </span>
          <span className="brand-name">InkSheet</span>
        </div>
        {hasDoc && fileName && (
          <>
            <span className="toolbar-sep" />
            <span className="doc-name" title={fileName}>
              {fileName}
            </span>
            {editCount > 0 && (
              <span className="edit-dot" title={`${editCount} item${editCount === 1 ? '' : 's'} added`}>
                {editCount}
              </span>
            )}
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
              title="Open another PDF"
            >
              <FolderOpen size={15} />
              <span>Open</span>
            </button>
            <button
              type="button"
              className="primary-btn"
              onClick={onExport}
              disabled={isExporting}
              title="Save edited PDF (Ctrl+S)"
            >
              <Download size={15} />
              <span>{isExporting ? 'Saving…' : 'Save PDF'}</span>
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
            <button type="button" className="ghost-btn" onClick={onNewBlank}>
              <FilePlus2 size={15} />
              <span>Blank Page</span>
            </button>
            <button type="button" className="primary-btn" onClick={onOpenClick}>
              <FolderOpen size={15} />
              <span>Open PDF</span>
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
        )}
      </div>
    </header>
  );
});

export default Toolbar;
