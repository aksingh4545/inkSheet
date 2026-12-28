import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  FileText,
  Pencil,
  Trash2,
  Clock,
  Search,
  Check,
  X,
  FolderOpen,
  Layers,
} from 'lucide-react';

function formatRelativeDate(ts) {
  if (!ts) return 'Recently';
  const diffMs = Date.now() - ts;
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return 'Yesterday';
  if (diffDay < 7) return `${diffDay}d ago`;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: new Date(ts).getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleDateString();
  }
}

function formatFullDate(ts) {
  if (!ts) return '';
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

const ProjectCard = memo(function ProjectCard({
  project,
  onOpen,
  onRename,
  onDelete,
}) {
  const [isRenaming, setIsRenaming] = useState(false);
  const [draftName, setDraftName] = useState(project.name);
  const inputRef = useRef(null);

  useEffect(() => {
    if (isRenaming) {
      setDraftName(project.name);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [isRenaming, project.name]);

  const commitRename = () => {
    const trimmed = draftName.trim();
    setIsRenaming(false);
    if (trimmed && trimmed !== project.name) {
      onRename(project.id, trimmed);
    }
  };

  const pageLabel =
    project.currentPage > 1 && project.pageCount > 1
      ? `p. ${project.currentPage} / ${project.pageCount}`
      : `${project.pageCount || 1} ${project.pageCount === 1 ? 'page' : 'pages'}`;

  return (
    <article
      className="project-card"
      onClick={() => {
        if (!isRenaming) onOpen(project.id);
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (isRenaming) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(project.id);
        }
      }}
      aria-label={`Open project ${project.name}`}
    >
      <div className="project-preview">
        <div className="project-preview-sheet">
          {project.previewDataUrl ? (
            <img
              src={project.previewDataUrl}
              alt={`Preview of ${project.name}`}
              loading="lazy"
              draggable={false}
            />
          ) : project.isBlank ? (
            <div className="project-preview-blank" aria-hidden="true">
              <div className="blank-lines">
                <span />
                <span />
                <span />
                <span />
              </div>
              <span className="blank-tag">Blank</span>
            </div>
          ) : (
            <div className="project-preview-placeholder" aria-hidden="true">
              <FileText size={28} strokeWidth={1.5} />
            </div>
          )}
        </div>

        <div className="project-preview-badges">
          <span className="project-badge" title={`${project.pageCount || 1} pages`}>
            <Layers size={10} />
            {pageLabel}
          </span>
          {project.editCount > 0 && (
            <span
              className="project-badge accent"
              title={`${project.editCount} saved annotation${project.editCount === 1 ? '' : 's'}`}
            >
              {project.editCount} {project.editCount === 1 ? 'edit' : 'edits'}
            </span>
          )}
        </div>

        <div
          className="project-card-actions"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="project-act-btn"
            title="Rename project"
            aria-label={`Rename ${project.name}`}
            onClick={() => setIsRenaming(true)}
          >
            <Pencil size={13} />
          </button>
          <button
            type="button"
            className="project-act-btn danger"
            title="Delete project"
            aria-label={`Delete ${project.name}`}
            onClick={() => onDelete(project)}
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      <div className="project-meta">
        {isRenaming ? (
          <div
            className="project-rename-row"
            onClick={(e) => e.stopPropagation()}
          >
            <input
              ref={inputRef}
              type="text"
              className="project-rename-input"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitRename();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setIsRenaming(false);
                }
              }}
              onBlur={commitRename}
              maxLength={80}
              aria-label="Project name"
            />
            <button
              type="button"
              className="project-rename-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={commitRename}
              aria-label="Save name"
            >
              <Check size={13} />
            </button>
            <button
              type="button"
              className="project-rename-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setIsRenaming(false)}
              aria-label="Cancel rename"
            >
              <X size={13} />
            </button>
          </div>
        ) : (
          <h3 className="project-title" title={project.name}>
            {project.name}
          </h3>
        )}

        <div className="project-subrow">
          <span
            className="project-date"
            title={`Last modified ${formatFullDate(project.updatedAt)}`}
          >
            <Clock size={11} />
            {formatRelativeDate(project.updatedAt)}
          </span>
          {project.fileName && (
            <span className="project-filename" title={project.fileName}>
              {project.isBlank ? 'Blank doc' : project.fileName}
            </span>
          )}
        </div>
      </div>
    </article>
  );
});

const ProjectHub = memo(function ProjectHub({
  projects,
  isLoading,
  onCreateNew,
  onOpenProject,
  onRenameProject,
  onDeleteProject,
}) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.fileName || '').toLowerCase().includes(q)
    );
  }, [projects, query]);

  return (
    <main className="hub-shell">
      <div className="hub-inner">
        <div className="hub-header">
          <div className="hub-heading">
            <h1 className="hub-title">Projects</h1>
            <p className="hub-sub">
              {isLoading
                ? 'Loading workspace…'
                : projects.length === 0
                  ? 'All projects auto-save locally so you can resume right where you left off.'
                  : `${projects.length} saved ${projects.length === 1 ? 'project' : 'projects'} · auto-saved locally`}
            </p>
          </div>

          <div className="hub-controls">
            {projects.length > 0 && (
              <div className="hub-search">
                <Search size={14} />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search projects…"
                  aria-label="Search projects"
                />
              </div>
            )}
            <button
              type="button"
              className="primary-btn hub-create-btn"
              onClick={() => onCreateNew(null)}
            >
              <Plus size={16} strokeWidth={2.4} />
              <span>Create New Project</span>
            </button>
          </div>
        </div>

        {isLoading ? (
          <div className="hub-empty">
            <p className="hub-empty-sub">Loading your saved projects…</p>
          </div>
        ) : projects.length === 0 ? (
          <div className="empty-state hub-empty-state">
            <div className="drop-card">
              <div className="drop-icon">
                <FolderOpen size={26} strokeWidth={1.8} />
              </div>
              <h2 className="drop-title">Start your first project</h2>
              <p className="drop-sub">
                Create a project from any PDF or a blank sheet. Every annotation, page change, and reading position is auto-saved.
              </p>
              <div className="drop-actions">
                <button
                  type="button"
                  className="drop-primary"
                  onClick={() => onCreateNew(null)}
                >
                  <Plus size={16} strokeWidth={2.4} />
                  Create New Project
                </button>
              </div>
              <div className="drop-hints">
                <span>Drop a PDF anywhere to create a project</span>
              </div>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="hub-empty">
            <p className="hub-empty-sub">No projects match “{query}”.</p>
            <button
              type="button"
              className="ghost-btn"
              onClick={() => setQuery('')}
            >
              Clear search
            </button>
          </div>
        ) : (
          <section className="project-grid" aria-label="Saved projects">
            {filtered.map((project) => (
              <ProjectCard
                key={project.id}
                project={project}
                onOpen={onOpenProject}
                onRename={onRenameProject}
                onDelete={onDeleteProject}
              />
            ))}
          </section>
        )}
      </div>
    </main>
  );
});

export default ProjectHub;
