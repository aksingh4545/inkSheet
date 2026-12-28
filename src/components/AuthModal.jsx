import { memo, useEffect, useState } from 'react';
import { X, LogIn, UserPlus, AlertCircle, CheckCircle2 } from 'lucide-react';
import {
  isFirebaseConfigured,
  signInWithEmail,
  signUpWithEmail,
  signInWithGoogle,
  resetPassword,
  formatAuthError,
} from '../firebase.js';

const AuthModal = memo(function AuthModal({ isOpen, onClose, onSignedIn }) {
  const [mode, setMode] = useState('signin'); // 'signin' | 'signup'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setInfo('');
    setSubmitting(false);

    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setInfo('');
    if (!email.trim() || !password) {
      setError('Enter both email and password.');
      return;
    }
    setSubmitting(true);
    try {
      const cred =
        mode === 'signup'
          ? await signUpWithEmail(email, password)
          : await signInWithEmail(email, password);
      onSignedIn?.(cred.user);
      setPassword('');
      onClose();
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    setError('');
    setInfo('');
    setSubmitting(true);
    try {
      const cred = await signInWithGoogle();
      onSignedIn?.(cred.user);
      onClose();
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = async () => {
    setError('');
    setInfo('');
    if (!email.trim()) {
      setError('Enter your email address first to reset your password.');
      return;
    }
    setSubmitting(true);
    try {
      await resetPassword(email);
      setInfo('Password reset email sent. Check your inbox.');
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="auth-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="auth-card">
        <button
          type="button"
          className="auth-close-btn"
          onClick={onClose}
          aria-label="Close sign-in dialog"
        >
          <X size={16} />
        </button>

        <h2 id="auth-modal-title" className="auth-title">
          {mode === 'signup' ? 'Create account' : 'Sign in to InkSheet'}
        </h2>
        <p className="auth-sub">
          {mode === 'signup'
            ? 'Save your account session across browser restarts.'
            : 'Keep your account signed in across reloads.'}
        </p>

        {!isFirebaseConfigured && (
          <div className="auth-alert info">
            <AlertCircle size={14} />
            <span>
              Firebase keys are not set yet. Paste your web app config into <code>.env</code> and
              rebuild (<code>npm run build</code>) to activate sign-in.
            </span>
          </div>
        )}

        {error && (
          <div className="auth-alert error" role="alert">
            <AlertCircle size={14} />
            <span>{error}</span>
          </div>
        )}

        {info && (
          <div className="auth-alert success" role="status">
            <CheckCircle2 size={14} />
            <span>{info}</span>
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          <label className="auth-field">
            <span>Email</span>
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              disabled={submitting || !isFirebaseConfigured}
              required
            />
          </label>

          <label className="auth-field">
            <span>Password</span>
            <input
              type="password"
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'signup' ? 'At least 6 characters' : 'Your password'}
              minLength={mode === 'signup' ? 6 : undefined}
              disabled={submitting || !isFirebaseConfigured}
              required
            />
          </label>

          <button
            type="submit"
            className="auth-primary-btn"
            disabled={submitting || !isFirebaseConfigured}
          >
            {mode === 'signup' ? <UserPlus size={15} /> : <LogIn size={15} />}
            <span>
              {submitting
                ? 'Please wait…'
                : mode === 'signup'
                  ? 'Create account'
                  : 'Sign in'}
            </span>
          </button>
        </form>

        <div className="auth-divider">
          <span>or</span>
        </div>

        <button
          type="button"
          className="auth-google-btn"
          onClick={handleGoogle}
          disabled={submitting || !isFirebaseConfigured}
        >
          Continue with Google
        </button>

        <div className="auth-footer">
          {mode === 'signin' ? (
            <>
              <button
                type="button"
                className="auth-link-btn"
                onClick={() => {
                  setMode('signup');
                  setError('');
                  setInfo('');
                }}
              >
                Need an account? Sign up
              </button>
              <button
                type="button"
                className="auth-link-btn"
                onClick={handleReset}
                disabled={submitting || !isFirebaseConfigured}
              >
                Forgot password?
              </button>
            </>
          ) : (
            <button
              type="button"
              className="auth-link-btn"
              onClick={() => {
                setMode('signin');
                setError('');
                setInfo('');
              }}
            >
              Already have an account? Sign in
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

export default AuthModal;
