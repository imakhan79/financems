"use client"

import { create } from "zustand"
import { persist } from "zustand/middleware"

interface UiState {
  sidebarCollapsed: boolean
  mobileNavOpen: boolean
  expandedGroups: Record<string, boolean>
  toggleSidebar: () => void
  setMobileNavOpen: (open: boolean) => void
  toggleGroup: (key: string) => void
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      mobileNavOpen: false,
      expandedGroups: { "heads-of-accounts": true },
      toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setMobileNavOpen: (open) => set({ mobileNavOpen: open }),
      toggleGroup: (key) =>
        set((s) => ({ expandedGroups: { ...s.expandedGroups, [key]: !(s.expandedGroups[key] ?? true) } })),
    }),
    {
      name: "abc-ui",
      // Rehydrated after mount (see StoreHydrator) so SSR and first client render match.
      skipHydration: true,
      partialize: (s) => ({ sidebarCollapsed: s.sidebarCollapsed, expandedGroups: s.expandedGroups }),
    },
  ),
)
