"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Eye, EyeOff, HeartPulse, Lock, Mail, ShieldAlert, Siren } from "lucide-react";
import { BrandMark } from "@/components/ui/BrandMark";
import { cx } from "@/lib/format";

const DEMO_MODE = process.env.NEXT_PUBLIC_DATA_MODE !== "live";

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState(DEMO_MODE ? "hamim@pulseguard.local" : "");
  const [password, setPassword] = useState(DEMO_MODE ? "pulseguard" : "");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError("Enter your email and password to continue.");
      return;
    }
    setSubmitting(true);
    try {
      if (DEMO_MODE) {
        await new Promise((resolve) => window.setTimeout(resolve, 350));
        router.push("/dashboard");
        return;
      }
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error ?? "Sign in failed. Check your credentials and try again.");
      }
      router.push("/dashboard");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Sign in failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-shell">
      <Link href="/" className="login-back">
        <ArrowLeft size={15} aria-hidden="true" />
        Back to live monitor
      </Link>

      <div className="login-card">
        <div className="login-form-panel">
          <Link href="/" className="brand login-brand" aria-label="PulseGuard home">
            <BrandMark size={36} />
            <span className="brand-word">PulseGuard</span>
          </Link>

          <div className="login-head">
            <p className="eyebrow">Caregiver access</p>
            <h1 className="login-title">Welcome back</h1>
            <p className="login-subtitle">Sign in to review live vitals, acknowledge alerts and manage the monitor.</p>
          </div>

          <form className="login-form" onSubmit={handleSubmit} noValidate>
            <label className="field">
              <span className="field__label">Email address</span>
              <span className="field__control">
                <Mail size={16} strokeWidth={1.8} aria-hidden="true" />
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  autoComplete="username"
                  required
                />
              </span>
            </label>

            <label className="field">
              <span className="field__label">Password</span>
              <span className="field__control">
                <Lock size={16} strokeWidth={1.8} aria-hidden="true" />
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  className="field__toggle"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </button>
              </span>
            </label>

            {error ? (
              <p className="login-error" role="alert">
                {error}
              </p>
            ) : null}

            <button type="submit" className={cx("btn btn--primary btn--lg login-submit")} disabled={submitting}>
              {submitting ? "Signing in…" : "Sign in to dashboard"}
              {!submitting ? <ArrowRight size={16} aria-hidden="true" /> : null}
            </button>
          </form>

          {DEMO_MODE ? (
            <p className="login-demo-note">
              <strong>Demo workspace.</strong> Any email and password will open the dashboard with realistic fixture data.
            </p>
          ) : (
            <p className="login-demo-note">
              Accounts are created by an administrator. Public visitors can use the live monitor without signing in.
            </p>
          )}
        </div>

        <div className="login-visual">
          <div className="login-visual__brand">
            <BrandMark size={34} />
            <span>PulseGuard</span>
          </div>
          <div className="login-visual__copy">
            <p className="eyebrow eyebrow--on-ink">Realtime monitoring</p>
            <h2 className="login-visual__title">Every heartbeat, clearly in view.</h2>
            <p className="login-visual__text">
              Live vitals from the ESP32 wearable, with fall detection, unusual heart-rate checks and an SOS button that
              reaches the web instantly.
            </p>
          </div>
          <ul className="login-feature-list">
            <li>
              <span className="login-feature__icon" aria-hidden="true">
                <HeartPulse size={17} />
              </span>
              <div>
                <p className="login-feature__title">Heart rate &amp; SpO₂, live</p>
                <p className="login-feature__detail">MAX30100 readings stream over Firebase in real time.</p>
              </div>
            </li>
            <li>
              <span className="login-feature__icon" aria-hidden="true">
                <ShieldAlert size={17} />
              </span>
              <div>
                <p className="login-feature__title">Fall &amp; emergency detection</p>
                <p className="login-feature__detail">MPU6050 motion plus unusual heart rate opens the siren dialog.</p>
              </div>
            </li>
            <li>
              <span className="login-feature__icon" aria-hidden="true">
                <Siren size={17} />
              </span>
              <div>
                <p className="login-feature__title">SOS button notifications</p>
                <p className="login-feature__detail">A physical press reaches caregivers in the browser and by push.</p>
              </div>
            </li>
          </ul>
          <p className="login-visual__foot">Prototype monitor · not a medical device</p>
        </div>
      </div>
    </div>
  );
}
