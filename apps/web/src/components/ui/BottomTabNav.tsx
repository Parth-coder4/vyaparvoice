"use client";

import * as React from "react";
import Link from "next/link";
import { usePosStore, type NavTab } from "@/store/posStore";
import { cn } from "@/lib/utils";

interface TabItem {
  id: NavTab;
  label: string;
  shortLabel: string;
  href: string;
  icon: (active: boolean) => React.ReactNode;
}

const TABS: TabItem[] = [
  {
    id: "pos",
    label: "Checkout POS",
    shortLabel: "POS",
    href: "/",
    icon: (active) => (
      <svg
        className={cn("w-5 h-5", active ? "text-primary" : "text-text/60")}
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={active ? 2.5 : 2}
          d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z"
        />
      </svg>
    ),
  },
  {
    id: "stock",
    label: "Stock Intake",
    shortLabel: "Stock",
    href: "/stock",
    icon: (active) => (
      <svg
        className={cn("w-5 h-5", active ? "text-primary" : "text-text/60")}
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={active ? 2.5 : 2}
          d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"
        />
      </svg>
    ),
  },
  {
    id: "radar",
    label: "Inventory Radar",
    shortLabel: "Radar",
    href: "/radar",
    icon: (active) => (
      <svg
        className={cn("w-5 h-5", active ? "text-primary" : "text-text/60")}
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={active ? 2.5 : 2}
          d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
        />
      </svg>
    ),
  },
  {
    id: "bills",
    label: "Bills",
    shortLabel: "Bills",
    href: "/bills",
    icon: (active) => (
      <svg
        className={cn("w-5 h-5", active ? "text-primary" : "text-text/60")}
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={active ? 2.5 : 2}
          d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01"
        />
      </svg>
    ),
  },
  {
    id: "ledger",
    label: "Udhaar Ledger",
    shortLabel: "Ledger",
    href: "/ledger",
    icon: (active) => (
      <svg
        className={cn("w-5 h-5", active ? "text-primary" : "text-text/60")}
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={active ? 2.5 : 2}
          d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
        />
      </svg>
    ),
  },
];

export interface BottomTabNavProps {
  activeTab?: NavTab;
  className?: string;
  onTabChange?: (tab: NavTab) => void;
}

export function BottomTabNav({
  activeTab: propTab,
  className,
  onTabChange,
}: BottomTabNavProps) {
  const storeTab = usePosStore((state) => state.activeTab);
  const activeTab = propTab ?? storeTab;
  const setActiveTab = usePosStore((state) => state.setActiveTab);

  const handleTabClick = (tabId: NavTab) => {
    setActiveTab(tabId);
    onTabChange?.(tabId);
  };

  return (
    <nav
      role="navigation"
      aria-label="Main Navigation"
      // CRITICAL layout contract (NFR3): BottomTabNav is fixed bottom-0 h-16
      // box-content + pb-safe keeps the interactive bar 64px tall while extending beneath gesture bars
      className={cn(
        "fixed bottom-0 left-0 right-0 h-16 box-content pb-safe px-safe z-40 bg-surface border-t border-text/10",
        "flex items-center justify-around px-1 sm:px-2 select-none",
        className
      )}
    >
      {TABS.map((tab) => {
        const isActive = activeTab === tab.id;
        return (
          <Link
            key={tab.id}
            href={tab.href}
            role="tab"
            aria-selected={isActive}
            aria-label={tab.label}
            onClick={() => handleTabClick(tab.id)}
            // Minimum 44x44px touch target (NFR3)
            className={cn(
              "min-h-[44px] min-w-[44px] flex flex-col items-center justify-center px-1 sm:px-2 py-1 rounded-md",
              "cursor-pointer transition-all duration-base font-base",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
              isActive
                ? "text-primary font-bold"
                : "text-text/70 hover:text-text hover:bg-text/5"
            )}
          >
            {tab.icon(isActive)}
            <span className="text-[10px] sm:text-[11px] leading-tight mt-0.5 whitespace-nowrap">
              <span className="sm:hidden">{tab.shortLabel}</span>
              <span className="hidden sm:inline">{tab.label}</span>
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
