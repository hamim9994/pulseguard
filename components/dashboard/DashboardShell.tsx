"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  ChevronDown,
  Cpu,
  ExternalLink,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  Settings,
  X,
} from "lucide-react";
import { AlertOverlay } from "@/components/alerts/AlertOverlay";
import { useAlertCenter } from "@/components/providers/AlertProvider";
import { Avatar } from "@/components/ui/Avatar";
import { BrandMark } from "@/components/ui/BrandMark";
import { ToastRegion } from "@/components/ui/ToastRegion";
import { ALERT_TYPE_META, buildDemoAlerts, DEMO_USER } from "@/lib/fixtures";
import { cx, formatRelative } from "@/lib/format";
import type { AlertRecord } from "@/lib/types";

const NAV_GROUPS = [
  {
    label: "Monitor",
    items: [
      { href: "/dashboard", label: "Overview", icon: LayoutDashboard, exact: true },
      { href: "/dashboard/alerts", label: "Alerts", icon: Bell, badge: true },
    ],
  },
  {
    label: "Manage",
    items: [
      { href: "/dashboard/device", label: "Device", icon: Cpu },
      { href: "/dashboard/settings", label: "Settings", icon: Settings },
    ],
  },
] as const;

const PAGE_TITLES: Record<string, string> = {
  "/dashboard": "Overview",
  "/dashboard/alerts": "Alerts",
  "/dashboard/device": "Device",
  "/dashboard/settings": "Settings",
};

function isActivePath(pathname: string, href: string, exact?: boolean): boolean {
  if (exact) return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

function useClickOutside<T extends HTMLElement>(onOutside: () => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const handler = (event: MouseEvent | TouchEvent) => {
      if (ref.current && event.target instanceof Node && !ref.current.contains(event.target)) {
        onOutside();
      }
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("touchstart", handler);
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("touchstart", handler);
    };
  }, [onOutside]);
  return ref;
}

interface SidebarContentProps {
  pathname: string;
  activeAlertCount: number;
  publicId: string;
  collapsed?: boolean;
  onNavigate?: () => void;
}

function SidebarContent({ pathname, activeAlertCount, publicId, collapsed, onNavigate }: SidebarContentProps) {
  return (
    <div className="sidebar__inner">
      <Link href="/dashboard" className="sidebar__brand" onClick={onNavigate} aria-label="PulseGuard overview">
        <BrandMark size={34} />
        <span className="brand-word">PulseGuard</span>
      </Link>

      <nav className="sidebar__nav" aria-label="Dashboard navigation">
        {NAV_GROUPS.map((group) => (
          <div className="nav-group" key={group.label}>
            <p className="nav-label">{group.label}</p>
            <ul className="nav-list">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = isActivePath(pathname, item.href, "exact" in item ? item.exact : false);
                const showBadge = "badge" in item && item.badge && activeAlertCount > 0;
                // The rail collapses to icons at ≤900px (labels hidden by CSS), so the
                // accessible name is always set explicitly, including the badge count.
                const ariaLabel = showBadge
                  ? `${item.label}, ${activeAlertCount} active alert${activeAlertCount === 1 ? "" : "s"}`
                  : item.label;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className={cx("nav-link", active && "is-active")}
                      aria-current={active ? "page" : undefined}
                      aria-label={ariaLabel}
                      title={collapsed ? item.label : undefined}
                      onClick={onNavigate}
                    >
                      <Icon size={18} strokeWidth={1.8} aria-hidden="true" className="nav-link__icon" />
                      <span className="nav-link__label">{item.label}</span>
                      {showBadge ? (
                        <span className="nav-link__badge" aria-hidden="true">
                          {activeAlertCount}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="sidebar__footer">
        <div className="sidebar-live-card">
          <div className="sidebar-live-card__row">
            <span className="status-dot status-dot--success" aria-hidden="true" />
            <span className="sidebar-live-card__eyebrow">Public live page</span>
          </div>
          <p className="sidebar-live-card__title">Share live vitals</p>
          <Link
            href={`/live/${publicId}`}
            target="_blank"
            rel="noreferrer"
            className="sidebar-live-card__link"
            aria-label="Open live view"
            onClick={onNavigate}
          >
            <Globe size={15} aria-hidden="true" />
            <span className="sidebar-live-card__link-text">Open live view</span>
            <ExternalLink size={13} aria-hidden="true" />
          </Link>
        </div>
        <div className="sidebar__note">
          <span className="status-dot status-dot--success" aria-hidden="true" />
          <span>ESP32 connected</span>
        </div>
      </div>
    </div>
  );
}

interface PaletteResult {
  id: string;
  kind: "page" | "alert";
  title: string;
  detail: string;
  href: string;
  alert?: AlertRecord;
}

export function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "/dashboard";
  const router = useRouter();
  const { notifications, activeNotificationCount, nowMs, device, dataMode } = useAlertCenter();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [seenIds, setSeenIds] = useState<Set<string>>(new Set());
  const [shortcutLabel, setShortcutLabel] = useState("Ctrl K");
  const paletteInputRef = useRef<HTMLInputElement>(null);

  const publicId = device.publicId;
  const navbarTitle = PAGE_TITLES[pathname] ?? (pathname.startsWith("/dashboard/alerts") ? "Alerts" : "Overview");

  useEffect(() => {
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
    setShortcutLabel(isMac ? "⌘K" : "Ctrl K");
  }, []);

  useEffect(() => {
    setMobileNavOpen(false);
    setPaletteOpen(false);
    setNotificationsOpen(false);
    setProfileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [mobileNavOpen]);

  const openPalette = useCallback(() => {
    setPaletteQuery("");
    setPaletteIndex(0);
    setPaletteOpen(true);
    setNotificationsOpen(false);
    setProfileOpen(false);
  }, []);

  const closePalette = useCallback(() => setPaletteOpen(false), []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((current) => {
          if (!current) {
            setPaletteQuery("");
            setPaletteIndex(0);
          }
          return !current;
        });
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  useEffect(() => {
    if (!paletteOpen) return;
    const timer = window.setTimeout(() => paletteInputRef.current?.focus(), 30);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closePalette();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, [paletteOpen, closePalette]);

  const alertPool = useMemo(() => buildDemoAlerts(nowMs), [nowMs]);

  const paletteResults = useMemo<PaletteResult[]>(() => {
    const pages: PaletteResult[] = [
      { id: "page-overview", kind: "page", title: "Overview", detail: "Live KPIs, charts, recent alerts", href: "/dashboard" },
      { id: "page-alerts", kind: "page", title: "Alerts", detail: "Search and manage alert history", href: "/dashboard/alerts" },
      { id: "page-device", kind: "page", title: "Device & sensors", detail: "Connection, thresholds, test tools", href: "/dashboard/device" },
      { id: "page-settings", kind: "page", title: "Settings", detail: "Sound, notifications, account", href: "/dashboard/settings" },
      { id: "page-live", kind: "page", title: "Public live page", detail: `/live/${publicId}`, href: `/live/${publicId}` },
    ];
    const query = paletteQuery.trim().toLowerCase();
    if (!query) return pages;
    const matchingPages = pages.filter((page) => `${page.title} ${page.detail}`.toLowerCase().includes(query));
    const matchingAlerts: PaletteResult[] = alertPool
      .filter((alert) =>
        `${alert.type} ${alert.summary} ${alert.note} ${alert.status} ${alert.id}`.toLowerCase().includes(query),
      )
      .slice(0, 5)
      .map((alert) => ({
        id: `alert-${alert.id}`,
        kind: "alert",
        title: alert.summary,
        detail: `${ALERT_TYPE_META[alert.type].label} · ${alert.patientName} · ${alert.status}`,
        href: `/dashboard/alerts?focus=${alert.id}`,
        alert,
      }));
    return [...matchingPages, ...matchingAlerts];
  }, [alertPool, paletteQuery, publicId]);

  useEffect(() => {
    setPaletteIndex(0);
  }, [paletteQuery]);

  const runPaletteResult = useCallback(
    (result: PaletteResult | undefined) => {
      if (!result) return;
      if (result.href.startsWith("/live/")) {
        window.open(result.href, "_blank", "noopener,noreferrer");
      } else {
        router.push(result.href);
      }
      setPaletteOpen(false);
    },
    [router],
  );

  const onPaletteKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setPaletteIndex((index) => Math.min(index + 1, paletteResults.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setPaletteIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      runPaletteResult(paletteResults[paletteIndex]);
    }
  };

  const notificationsRef = useClickOutside<HTMLDivElement>(() => setNotificationsOpen(false));
  const profileRef = useClickOutside<HTMLDivElement>(() => setProfileOpen(false));

  const unreadCount = notifications.filter((item) => !seenIds.has(item.id)).length;

  const toggleNotifications = () => {
    setNotificationsOpen((open) => {
      const next = !open;
      if (next) {
        setSeenIds(new Set(notifications.map((item) => item.id)));
        setProfileOpen(false);
      }
      return next;
    });
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <SidebarContent pathname={pathname} activeAlertCount={activeNotificationCount} publicId={publicId} />
      </aside>

      {mobileNavOpen ? (
        <div className="mobile-drawer" role="dialog" aria-modal="true" aria-label="Navigation">
          <button
            type="button"
            className="mobile-drawer__backdrop"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation"
          />
          <div className="mobile-drawer__panel">
            <button
              type="button"
              className="icon-btn mobile-drawer__close"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation"
            >
              <X size={18} aria-hidden="true" />
            </button>
            <SidebarContent
              pathname={pathname}
              activeAlertCount={activeNotificationCount}
              publicId={publicId}
              onNavigate={() => setMobileNavOpen(false)}
            />
          </div>
        </div>
      ) : null}

      <div className="app-frame">
        <header className="topbar">
          <div className="topbar__left">
            <button
              type="button"
              className="icon-btn topbar__menu"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
            >
              <Menu size={19} aria-hidden="true" />
            </button>
            <h1 className="topbar__title">{navbarTitle}</h1>
          </div>

          <button type="button" className="search-trigger" onClick={openPalette} aria-label="Search alerts and pages">
            <Search size={16} strokeWidth={1.9} aria-hidden="true" />
            <span className="search-trigger__text">Search alerts, devices…</span>
            <kbd>{shortcutLabel}</kbd>
          </button>

          <div className="topbar__right">
            <button
              type="button"
              className="icon-btn topbar__search-mobile"
              onClick={openPalette}
              aria-label="Search alerts and pages"
            >
              <Search size={18} strokeWidth={1.9} aria-hidden="true" />
            </button>

            <div className="popover-anchor" ref={notificationsRef}>
              <button
                type="button"
                className={cx("icon-btn", notificationsOpen && "is-pressed")}
                onClick={toggleNotifications}
                aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ""}`}
                aria-expanded={notificationsOpen}
                aria-haspopup="menu"
              >
                <Bell size={18} strokeWidth={1.85} aria-hidden="true" />
                {unreadCount > 0 ? <span className="icon-btn__badge">{unreadCount > 9 ? "9+" : unreadCount}</span> : null}
              </button>

              {notificationsOpen ? (
                <div className="popover popover--notifications" role="menu" aria-label="Notifications">
                  <div className="popover__head">
                    <p className="popover__title">Notifications</p>
                    <span className="popover__meta">
                      {dataMode === "live" ? "Live channel" : "Demo feed"}
                    </span>
                  </div>
                  <ul className="notification-list">
                    {notifications.slice(0, 6).map((item) => (
                      <li key={item.id}>
                        <Link
                          href={
                            item.href ??
                            (item.id.startsWith("notification-")
                              ? `/dashboard/alerts?focus=${encodeURIComponent(item.id.slice("notification-".length))}`
                              : "/dashboard/alerts")
                          }
                          className="notification-item"
                          role="menuitem"
                          onClick={() => setNotificationsOpen(false)}
                        >
                          <span className={`notification-item__dot notification-item__dot--${item.tone}`} aria-hidden="true" />
                          <span className="notification-item__copy">
                            <span className="notification-item__title">{item.title}</span>
                            <span className="notification-item__detail">{item.detail}</span>
                            <span className="notification-item__time">{formatRelative(item.time, nowMs)}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <div className="popover__foot">
                    <Link href="/dashboard/alerts" className="text-link" onClick={() => setNotificationsOpen(false)}>
                      View all alerts
                    </Link>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="popover-anchor" ref={profileRef}>
              <button
                type="button"
                className={cx("profile-trigger", profileOpen && "is-pressed")}
                onClick={() => {
                  setProfileOpen((open) => !open);
                  setNotificationsOpen(false);
                }}
                aria-label="Open profile menu"
                aria-expanded={profileOpen}
                aria-haspopup="menu"
              >
                <Avatar initials={DEMO_USER.initials} size="sm" />
                <span className="profile-trigger__copy">
                  <span className="profile-trigger__name">{DEMO_USER.name}</span>
                  <span className="profile-trigger__role">{DEMO_USER.role}</span>
                </span>
                <ChevronDown size={15} strokeWidth={1.9} aria-hidden="true" className="profile-trigger__chevron" />
              </button>

              {profileOpen ? (
                <div className="popover popover--profile" role="menu" aria-label="Profile menu">
                  <div className="profile-card">
                    <Avatar initials={DEMO_USER.initials} size="md" />
                    <div>
                      <p className="profile-card__name">{DEMO_USER.name}</p>
                      <p className="profile-card__role">{DEMO_USER.role}</p>
                    </div>
                  </div>
                  <div className="popover__divider" />
                  <Link href="/dashboard/settings" className="popover__item" role="menuitem" onClick={() => setProfileOpen(false)}>
                    <Settings size={16} strokeWidth={1.85} aria-hidden="true" />
                    Settings
                  </Link>
                  <Link
                    href={`/live/${publicId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="popover__item"
                    role="menuitem"
                    onClick={() => setProfileOpen(false)}
                  >
                    <Globe size={16} strokeWidth={1.85} aria-hidden="true" />
                    Public live page
                  </Link>
                  <div className="popover__divider" />
                  <Link href="/login" className="popover__item popover__item--muted" role="menuitem" onClick={() => setProfileOpen(false)}>
                    <LogOut size={16} strokeWidth={1.85} aria-hidden="true" />
                    Sign out
                  </Link>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <main className="main">{children}</main>
      </div>

      {paletteOpen ? (
        <div className="palette-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && closePalette()}>
          <div className="palette" role="dialog" aria-modal="true" aria-label="Search PulseGuard">
            <div className="palette__search">
              <Search size={18} strokeWidth={1.9} aria-hidden="true" />
              <input
                ref={paletteInputRef}
                type="text"
                value={paletteQuery}
                onChange={(event) => setPaletteQuery(event.target.value)}
                onKeyDown={onPaletteKeyDown}
                placeholder="Search alerts, pages, devices…"
                aria-label="Search alerts, pages and devices"
                autoComplete="off"
              />
              <kbd>Esc</kbd>
            </div>
            <div className="palette__results">
              {paletteResults.length === 0 ? (
                <div className="palette__empty">
                  <p className="palette__empty-title">No matches for “{paletteQuery}”</p>
                  <p className="palette__empty-detail">Try an alert type, such as fall, oxygen or SOS.</p>
                </div>
              ) : (
                <>
                  {paletteResults.some((result) => result.kind === "page") ? (
                    <p className="palette__section">Pages</p>
                  ) : null}
                  <ul className="palette__list">
                    {paletteResults.map((result, index) => (
                      <li key={result.id}>
                        {result.kind === "alert" && (index === 0 || paletteResults[index - 1].kind === "page") ? (
                          <p className="palette__section palette__section--inline">Alerts</p>
                        ) : null}
                        <button
                          type="button"
                          className={cx("palette__item", paletteIndex === index && "is-active")}
                          onMouseEnter={() => setPaletteIndex(index)}
                          onClick={() => runPaletteResult(result)}
                        >
                          <span className="palette__item-icon" aria-hidden="true">
                            {result.kind === "page" ? <LayoutDashboard size={16} /> : <Bell size={16} />}
                          </span>
                          <span className="palette__item-copy">
                            <span className="palette__item-title">{result.title}</span>
                            <span className="palette__item-detail">{result.detail}</span>
                          </span>
                          <span className="palette__item-hint">Open</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
            <div className="palette__foot">
              <span><kbd>↑</kbd><kbd>↓</kbd> to navigate</span>
              <span><kbd>Enter</kbd> to open</span>
              <span><kbd>Esc</kbd> to close</span>
            </div>
          </div>
        </div>
      ) : null}

      <AlertOverlay viewer="admin" />
      <ToastRegion />
    </div>
  );
}
