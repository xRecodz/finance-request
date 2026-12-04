"use client";

import { ClipboardList, Inbox, LayoutDashboard, PlusCircle } from "lucide-react";
import { AppShell, type NavItem } from "@/components/AppShell";
import { Guard } from "@/components/Guard";
import { useAuth } from "@/lib/auth";

const nav: NavItem[] = [
  { href: "/approval", label: "Dashboard", icon: LayoutDashboard, match: "exact" },
  { href: "/approval/requests", label: "Antrian & Riwayat", icon: Inbox, match: "prefix" },
  {
    href: "/pemohon/requests",
    label: "Pengajuan Saya",
    icon: ClipboardList,
    match: "exact",
  },
  {
    href: "/pemohon/requests/new",
    label: "Buat Pengajuan",
    icon: PlusCircle,
    variant: "primary",
    match: "exact",
  },
];

export default function ApprovalLayout({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const items = user?.role === "VERIFIER_LPJ" ? nav.slice(0, 2) : nav;
  return (
    <Guard roles={["APPROVER", "MANAGER", "ADMIN", "VERIFIER_LPJ"]}>
      <AppShell title="Portal Approval" nav={items}>
        {children}
      </AppShell>
    </Guard>
  );
}
