import { memo, useEffect, useRef, useState } from 'react';
import {
  Minus,
  Plus,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Bold,
  Italic,
  Copy,
  Trash2,
  ChevronDown,
  Layers,
  ArrowUp,
  ArrowDown,
  ArrowUpFromLine,
  ArrowDownToLine,
  ImageUp,
  MoveHorizontal,
  Lock,
  Unlock,
} from 'lucide-react';
import { FONTS, FONT_GROUPS, getFontById } from '../fonts.js';
import { clampSpace } from '../layoutUtils.js';

function SpacingControlsGroup({ element, onChange, disabled = false }) {
  const before = clampSpace(element.spaceBefore);
  const after = clampSpace(element.spaceAfter);

  return (
    <div className="spacing-group" title="Non-destructive spacing offset (points)">
      <div className="space-stepper">
        <span className="space-tag" title="Space before (pt)">
          <ArrowUpFromLine size={12} />
        </span>
        <button
          type="button"
          className="ins-icon-btn space-btn"
          onClick={() => onChange({ spaceBefore: clampSpace(before - 8) })}
          disabled={disabled || before <= 0}
          aria-label="Decrease space before"
          title="Less space before"
        >
          <Minus size={11} />
        </button>
        <input
          type="number"
          min={0}
          max={320}
          value={before}
          disabled={disabled}
          onChange={(e) => onChange({ spaceBefore: clampSpace(e.target.value) })}
          className="space-input"
          aria-label="Space before in points"
        />
        <button
          type="button"
          className="ins-icon-btn space-btn"
          onClick={() => onChange({ spaceBefore: clampSpace(before + 8) })}
          disabled={disabled}
          aria-label="Increase space before"
          title="More space before"
        >
          <Plus size={11} />
        </button>
      </div>

      <div className="space-stepper">
        <span className="space-tag" title="Space after (pt)">
          <ArrowDownToLine size={12} />
        </span>
        <button
          type="button"
          className="ins-icon-btn space-btn"
          onClick={() => onChange({ spaceAfter: clampSpace(after - 8) })}
          disabled={disabled || after <= 0}
          aria-label="Decrease space after"
          title="Less space after"
        >
          <Minus size={11} />
        </button>
        <input
          type="number"
          min={0}
          max={320}
          value={after}
          disabled={disabled}
          onChange={(e) => onChange({ spaceAfter: clampSpace(e.target.value) })}
          className="space-input"
          aria-label="Space after in points"
        />
        <button
          type="button"
          className="ins-icon-btn space-btn"
          onClick={() => onChange({ spaceAfter: clampSpace(after + 8) })}
          disabled={disabled}
          aria-label="Increase space after"
          title="More space after"
        >
          <Plus size={11} />
        </button>
      </div>
    </div>
  );
}

const INK_COLORS = [
  { hex: '#111111', label: 'Ink Black' },
  { hex: '#1B4D89', label: 'Blue Pen' },
  { hex: '#4A4844', label: 'Graphite' },
  { hex: '#8B1E24', label: 'Crimson' },
  { hex: '#1E5631', label: 'Forest' },
];

const COVER_COLORS = [
  { hex: '#FFFFFF', label: 'White' },
  { hex: '#FAF8F3', label: 'Paper Cream' },
  { hex: '#000000', label: 'Black' },
  { hex: '#363532', label: 'Charcoal' },
];

const Inspector = memo(function Inspector({
  element,
  onChange,
  onDuplicate,
  onDelete,
  onReorder,
  onReplaceImage,
}) {
  const [fontMenuOpen, setFontMenuOpen] = useState(false);
  const dropdownRef = useRef(null);

  useEffect(() => {
    setFontMenuOpen(false);
  }, [element?.id]);

  useEffect(() => {
    if (!fontMenuOpen) return;
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setFontMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [fontMenuOpen]);

  if (!element) return null;

  if (element.type === 'text') {
    const activeFont = getFontById(element.fontId);
    const size = Math.round(element.fontSize);

    return (
      <div className="inspector" role="toolbar" aria-label="Text formatting">
        <div className="font-dropdown" ref={dropdownRef}>
          <button
            type="button"
            className="font-trigger"
            onClick={() => setFontMenuOpen((v) => !v)}
            title="Choose font"
          >
            <span
              className="font-trigger-label"
              style={{ fontFamily: `"${activeFont.family}", sans-serif` }}
            >
              {activeFont.name}
            </span>
            <span className="font-trigger-badge">
              {activeFont.category === 'Handwriting' ? 'Script' : activeFont.category}
            </span>
            <ChevronDown size={14} className={fontMenuOpen ? 'flipped' : ''} />
          </button>

          {fontMenuOpen && (
            <div className="font-menu">
              {FONT_GROUPS.map((group) => {
                const items = FONTS.filter((f) => f.category === group);
                if (!items.length) return null;
                return (
                  <div key={group} className="font-group">
                    <div className="font-group-label">{group}</div>
                    {items.map((font) => (
                      <button
                        key={font.id}
                        type="button"
                        className={`font-option ${element.fontId === font.id ? 'active' : ''}`}
                        onClick={() => {
                          onChange({
                            fontId: font.id,
                            bold: font.boldFile ? element.bold : false,
                            italic: font.italicFile ? element.italic : false,
                          });
                          setFontMenuOpen(false);
                        }}
                      >
                        <span
                          className="font-option-name"
                          style={{
                            fontFamily: `"${font.family}", sans-serif`,
                            fontSize: font.category === 'Handwriting' ? '18px' : '14px',
                          }}
                        >
                          {font.name}
                        </span>
                        <span
                          className="font-option-sample"
                          style={{ fontFamily: `"${font.family}", sans-serif` }}
                        >
                          Aa
                        </span>
                      </button>
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <span className="ins-sep" />

        <div className="stepper">
          <button
            type="button"
            className="ins-icon-btn"
            onClick={() => onChange({ fontSize: Math.max(8, size - 2) })}
            title="Smaller text"
            aria-label="Decrease font size"
          >
            <Minus size={13} />
          </button>
          <input
            type="number"
            min={8}
            max={120}
            value={size}
            onChange={(e) => {
              const v = parseInt(e.target.value, 10);
              if (!Number.isNaN(v)) {
                onChange({ fontSize: Math.min(120, Math.max(8, v)) });
              }
            }}
            className="size-input"
            aria-label="Font size"
          />
          <button
            type="button"
            className="ins-icon-btn"
            onClick={() => onChange({ fontSize: Math.min(120, size + 2) })}
            title="Larger text"
            aria-label="Increase font size"
          >
            <Plus size={13} />
          </button>
        </div>

        <span className="ins-sep" />

        <div className="ins-btn-pair">
          <button
            type="button"
            className={`ins-icon-btn ${element.bold ? 'active' : ''}`}
            onClick={() => onChange({ bold: !element.bold })}
            title={activeFont.boldFile ? 'Bold' : 'Bold (faux bold)'}
            aria-label="Bold"
          >
            <Bold size={14} />
          </button>
          <button
            type="button"
            className={`ins-icon-btn ${element.italic ? 'active' : ''}`}
            onClick={() => onChange({ italic: !element.italic })}
            title={activeFont.italicFile ? 'Italic' : 'Italic (slanted)'}
            aria-label="Italic"
          >
            <Italic size={14} />
          </button>
        </div>

        <span className="ins-sep" />

        <div className="ins-btn-pair">
          {[
            { value: 'left', Icon: AlignLeft, label: 'Align left' },
            { value: 'center', Icon: AlignCenter, label: 'Align center' },
            { value: 'right', Icon: AlignRight, label: 'Align right' },
          ].map(({ value, Icon, label }) => (
            <button
              key={value}
              type="button"
              className={`ins-icon-btn ${(element.align || 'left') === value ? 'active' : ''}`}
              onClick={() => onChange({ align: value })}
              title={label}
              aria-label={label}
            >
              <Icon size={14} />
            </button>
          ))}
        </div>

        <span className="ins-sep" />

        <div className="swatch-row">
          {INK_COLORS.map((c) => (
            <button
              key={c.hex}
              type="button"
              className={`swatch ${element.color?.toLowerCase() === c.hex.toLowerCase() ? 'active' : ''}`}
              style={{ backgroundColor: c.hex }}
              onClick={() => onChange({ color: c.hex })}
              title={c.label}
              aria-label={c.label}
            />
          ))}
          <label className="swatch swatch-custom" title="Custom color">
            <input
              type="color"
              value={element.color || '#111111'}
              onChange={(e) => onChange({ color: e.target.value })}
            />
          </label>
        </div>

        <span className="ins-sep" />

        <SpacingControlsGroup element={element} onChange={onChange} />

        <span className="ins-sep" />

        <div className="ins-btn-pair">
          <button
            type="button"
            className="ins-icon-btn"
            onClick={onDuplicate}
            title="Duplicate (Ctrl+D)"
            aria-label="Duplicate"
          >
            <Copy size={14} />
          </button>
          <button
            type="button"
            className="ins-icon-btn danger"
            onClick={onDelete}
            title="Delete (Del)"
            aria-label="Delete"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
    );
  }

  if (element.type === 'image') {
    const opacityPct = Math.round((element.opacity ?? 1) * 100);
    const isFlow = element.flow === 'flow';
    const isLocked = Boolean(element.locked);
    return (
      <div className="inspector" role="toolbar" aria-label="Image properties">
        <span className="ins-label">
          {isLocked ? <Lock size={13} /> : <Layers size={13} />}
          {isLocked ? 'Image (Locked)' : 'Image'}
        </span>

        <span className="ins-sep" />

        <div className="flow-toggle" role="group" aria-label="Image positioning mode">
          <button
            type="button"
            className={`flow-btn ${!isFlow ? 'active' : ''}`}
            onClick={() => onChange({ flow: 'free' })}
            disabled={isLocked}
            title="Free floating placement anywhere on the page"
          >
            Free
          </button>
          <button
            type="button"
            className={`flow-btn ${isFlow ? 'active' : ''}`}
            onClick={() => onChange({ flow: 'flow' })}
            disabled={isLocked}
            title="Flow mode: snaps horizontally and participates in spacing"
          >
            Flow
          </button>
        </div>

        <div className="ins-btn-pair">
          {[
            { value: 'left', Icon: AlignLeft, label: 'Align image left' },
            { value: 'center', Icon: AlignCenter, label: 'Align image center' },
            { value: 'right', Icon: AlignRight, label: 'Align image right' },
          ].map(({ value, Icon, label }) => (
            <button
              key={value}
              type="button"
              className={`ins-icon-btn ${(element.align || 'center') === value ? 'active' : ''}`}
              onClick={() => onChange({ align: value })}
              disabled={isLocked}
              title={label}
              aria-label={label}
            >
              <Icon size={14} />
            </button>
          ))}
          <button
            type="button"
            className="ins-icon-btn"
            onClick={() => onChange({ __fitWidth: true })}
            disabled={isLocked}
            title="Fit to page content width"
            aria-label="Fit image to content width"
          >
            <MoveHorizontal size={14} />
          </button>
          <button
            type="button"
            className="ins-icon-btn"
            onClick={onReplaceImage}
            disabled={isLocked}
            title="Replace photo"
            aria-label="Replace photo"
          >
            <ImageUp size={14} />
          </button>
        </div>

        <span className="ins-sep" />

        <label className={`opacity-control ${isLocked ? 'disabled' : ''}`} title="Image opacity (handy for signatures)">
          <span className="opacity-label">Opacity</span>
          <input
            type="range"
            min={10}
            max={100}
            step={5}
            value={opacityPct}
            disabled={isLocked}
            onChange={(e) => onChange({ opacity: Number(e.target.value) / 100 })}
          />
          <span className="opacity-val">{opacityPct}%</span>
        </label>

        <span className="ins-sep" />

        <SpacingControlsGroup element={element} onChange={onChange} disabled={isLocked} />

        <span className="ins-sep" />

        <div className="ins-btn-pair">
          <button
            type="button"
            className="ins-icon-btn"
            onClick={() => onReorder('down')}
            disabled={isLocked}
            title="Send backward"
            aria-label="Send backward"
          >
            <ArrowDown size={14} />
          </button>
          <button
            type="button"
            className="ins-icon-btn"
            onClick={() => onReorder('up')}
            disabled={isLocked}
            title="Bring forward"
            aria-label="Bring forward"
          >
            <ArrowUp size={14} />
          </button>
        </div>

        <span className="ins-sep" />

        <div className="ins-btn-pair">
          <button
            type="button"
            className={`ins-icon-btn lock-toggle ${isLocked ? 'locked-active' : ''}`}
            onClick={() => onChange({ locked: !isLocked })}
            title={isLocked ? 'Unlock image (allow move, resize & delete)' : 'Lock image (prevent move, resize & delete)'}
            aria-label={isLocked ? 'Unlock image' : 'Lock image'}
            aria-pressed={isLocked}
          >
            {isLocked ? <Lock size={14} /> : <Unlock size={14} />}
          </button>
          <button
            type="button"
            className="ins-icon-btn"
            onClick={onDuplicate}
            title="Duplicate (Ctrl+D)"
            aria-label="Duplicate"
          >
            <Copy size={14} />
          </button>
          <button
            type="button"
            className="ins-icon-btn danger"
            onClick={onDelete}
            disabled={isLocked}
            title={isLocked ? 'Unlock image to delete' : 'Delete (Del)'}
            aria-label="Delete"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="inspector" role="toolbar" aria-label="Cover block properties">
      <span className="ins-label">Cover Block</span>

      <span className="ins-sep" />

      <div className="swatch-row">
        {COVER_COLORS.map((c) => (
          <button
            key={c.hex}
            type="button"
            className={`swatch ${element.color?.toLowerCase() === c.hex.toLowerCase() ? 'active' : ''}`}
            style={{ backgroundColor: c.hex }}
            onClick={() => onChange({ color: c.hex })}
            title={c.label}
            aria-label={c.label}
          />
        ))}
        <label className="swatch swatch-custom" title="Custom fill color">
          <input
            type="color"
            value={element.color || '#FFFFFF'}
            onChange={(e) => onChange({ color: e.target.value })}
          />
        </label>
      </div>

      <span className="ins-sep" />

      <SpacingControlsGroup element={element} onChange={onChange} />

      <span className="ins-sep" />

      <div className="ins-btn-pair">
        <button
          type="button"
          className="ins-icon-btn"
          onClick={() => onReorder('down')}
          title="Send backward"
          aria-label="Send backward"
        >
          <ArrowDown size={14} />
        </button>
        <button
          type="button"
          className="ins-icon-btn"
          onClick={() => onReorder('up')}
          title="Bring forward"
          aria-label="Bring forward"
        >
          <ArrowUp size={14} />
        </button>
      </div>

      <span className="ins-sep" />

      <div className="ins-btn-pair">
        <button
          type="button"
          className="ins-icon-btn"
          onClick={onDuplicate}
          title="Duplicate (Ctrl+D)"
          aria-label="Duplicate"
        >
          <Copy size={14} />
        </button>
        <button
          type="button"
          className="ins-icon-btn danger"
          onClick={onDelete}
          title="Delete (Del)"
          aria-label="Delete"
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  );
});

export default Inspector;
