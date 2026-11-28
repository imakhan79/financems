"use client"

import { useEffect } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { ChevronDown, PanelLeftClose, PanelLeftOpen } from "lucide-react"
import { NAV_MODULES, type NavModule } from "@/lib/navigation"
import { useUiStore } from "@/stores/ui-store"
import { cn } from "@/lib/utils"

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(href + "/")
}

const itemBase =
  "flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"

function ModuleItem({ mod, collapsed, onNavigate }: { mod: NavModule; collapsed: boolean; onNavigate?: () => void }) {
  const pathname = usePathname()
  const expanded = useUiStore((s) => s.expandedGroups[mod.key] ?? true)
  const toggleGroup = useUiStore((s) => s.toggleGroup)
  const Icon = mod.icon

  if (mod.href) {
    const active = isActive(pathname, mod.href)
    return (
      <Link
        href={mod.href}
        onClick={onNavigate}
        title={collapsed ? mod.title : undefined}
        aria-current={active ? "page" : undefined}
        className={cn(
          itemBase,
          active
            ? "bg-sidebar-primary text-sidebar-primary-foreground"
            : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
          collapsed && "justify-center px-2",
        )}
      >
        <Icon className="size-4 shrink-0" />
        {!collapsed && <span>{mod.title}</span>}
      </Link>
    )
  }

  const childActive = mod.children?.some((c) => isActive(pathname, c.href)) ?? false

  if (collapsed) {
    return (
      <div className="mt-1 flex flex-col gap-1 border-t border-sidebar-border pt-2">
        {mod.children?.map((c) => {
          const ChildIcon = c.icon
          const active = isActive(pathname, c.href)
          return (
            <Link
              key={c.href}
              href={c.href}
              onClick={onNavigate}
              title={`${mod.title}: ${c.title}`}
              aria-current={active ? "page" : undefined}
              className={cn(
                itemBase,
                "justify-center px-2",
                active ? "bg-sidebar-primary text-sidebar-primary-foreground" : "text-sidebar-foreground/80 hover:bg-sidebar-accent",
              )}
            >
              <ChildIcon className="size-4" />
            </Link>
          )
        })}
      </div>
    )
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => toggleGroup(mod.key)}
        aria-expanded={expanded}
        className={cn(itemBase, "text-sidebar-foreground/80 hover:bg-sidebar-accent", childActive && "text-sidebar-foreground")}
      >
        <Icon className="size-4 shrink-0" />
        <span className="flex-1 text-left">{mod.title}</span>
        <ChevronDown className={cn("size-4 transition-transform", !expanded && "-rotate-90")} />
      </button>
      {expanded && (
        <ul className="mt-1 ml-5 flex flex-col gap-0.5 border-l border-sidebar-border pl-3">
          {mod.children?.map((c) => {
            const active = isActive(pathname, c.href)
            return (
              <li key={c.href}>
                <Link
                  href={c.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative block rounded-md px-3 py-1.5 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                    active
                      ? // Teal bar over the group's left rule marks the current page.
                        "bg-sidebar-accent font-medium text-sidebar-accent-foreground before:absolute before:inset-y-1.5 before:-left-[13px] before:w-0.5 before:rounded-full before:bg-sidebar-ring"
                      : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                  )}
                >
                  {c.title}
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export function SidebarNav({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  return (
    <nav aria-label="Main" className="flex flex-col gap-1">
      {NAV_MODULES.map((m) => (
        <ModuleItem key={m.key} mod={m} collapsed={collapsed} onNavigate={onNavigate} />
      ))}
    </nav>
  )
}

export function Brand({ collapsed }: { collapsed?: boolean }) {
  return (
    <Link href="/dashboard" className="flex items-center gap-2.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-sidebar-primary text-[11px] font-bold tracking-tight text-sidebar-primary-foreground">
        ABC
      </span>
      {!collapsed && (
        <span className="leading-tight">
          <span className="block text-sm font-semibold">ABC Enterprise</span>
          <span className="block text-xs text-sidebar-foreground/60">Finance Management</span>
        </span>
      )}
    </Link>
  )
}

export function AppSidebar() {
  const collapsed = useUiStore((s) => s.sidebarCollapsed)
  const toggle = useUiStore((s) => s.toggleSidebar)
  useEffect(() => {
    void useUiStore.persist.rehydrate()
  }, [])
  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-svh shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 md:flex",
        collapsed ? "w-16" : "w-64",
      )}
    >
      <div className={cn("flex h-14 items-center border-b border-sidebar-border px-4", collapsed && "justify-center px-2")}>
        <Brand collapsed={collapsed} />
      </div>
      <div className="flex-1 overflow-y-auto p-3">
        <SidebarNav collapsed={collapsed} />
      </div>
      <div className="border-t border-sidebar-border p-3">
        <button
          type="button"
          onClick={toggle}
          className={cn(
            "flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm text-sidebar-foreground/70 hover:bg-sidebar-accent",
            collapsed && "justify-center px-2",
          )}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? (
            <PanelLeftOpen className="size-4" />
          ) : (
            <>
              <PanelLeftClose className="size-4" />
              <span>Collapse</span>
            </>
          )}
        </button>
      </div>
    </aside>
  )
}
