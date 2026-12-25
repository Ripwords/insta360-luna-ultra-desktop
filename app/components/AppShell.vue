<script setup lang="ts">
import type { NavigationMenuItem } from "@nuxt/ui";
import appIcon from "../../src-tauri/icons/128x128.png";

const { active } = useDownloads();
const { enabled: webcamOn } = useWebcam();
useCameraTelemetryFeed();
useLocalControlHost();

const WEBCAM_ON = "Webcam mode on";

/**
 * The app always starts with the sidebar collapsed. Its width is remembered
 * between launches, but whether it was open is not, so the saved state is read
 * as collapsed. Doing it there means it never shows open first.
 */
const sidebarCollapsed = ref(true);
const sidebarStorage = {
  serializer: {
    read: (saved: string) => ({ ...JSON.parse(saved), collapsed: true }),
    write: (state: unknown) => JSON.stringify(state),
  },
};

/**
 * The Camera item while webcam mode is on: a webcam icon beside the label
 * (the `camera-trailing` slot), or, collapsed to an icon, a dot on the icon and
 * the state in its tooltip.
 */
function cameraIndicator(collapsed: boolean): Partial<NavigationMenuItem> {
  if (!webcamOn.value) return {};
  if (collapsed) {
    return {
      chip: { color: "primary" },
      tooltip: { text: `Camera · ${WEBCAM_ON}` },
      "aria-label": `Camera, ${WEBCAM_ON.toLowerCase()}`,
    };
  }
  return { slot: "camera" };
}

const navItems = (collapsed: boolean): NavigationMenuItem[][] => [
  [
    {
      label: "Camera",
      icon: "i-lucide-camera",
      to: "/camera",
      ...cameraIndicator(collapsed),
    },
    {
      label: "Gallery",
      icon: "i-lucide-images",
      to: "/gallery",
    },
    {
      label: "Downloads",
      icon: "i-lucide-arrow-down-to-line",
      to: "/downloads",
      badge: active.value.length > 0 ? String(active.value.length) : undefined,
    },
  ],
  [
    {
      label: "Settings",
      icon: "i-lucide-settings",
      to: "/settings",
    },
  ],
];
</script>

<template>
  <UDashboardGroup storage="local" storage-key="luna-dashboard" :storage-options="sidebarStorage">
    <!--
      Collapsed, the sidebar is as wide as its minimum. That has to hold a 2rem
      icon, 1rem of padding on both sides and the 1px border, or the icons are
      cut off.
    -->
    <UDashboardSidebar
      v-model:collapsed="sidebarCollapsed"
      collapsible
      resizable
      :min-size="12"
      :default-size="16"
      :max-size="20"
      class="min-w-[calc(4rem+1px)]"
    >
      <template #header="{ collapsed }">
        <NuxtLink
          to="/camera"
          class="flex items-center gap-2.5 overflow-hidden"
          aria-label="Luna Ultra home"
        >
          <img :src="appIcon" alt="" class="size-8 shrink-0" />
          <span
            v-if="!collapsed"
            class="truncate text-sm font-semibold tracking-tight text-highlighted"
          >
            Luna Ultra
          </span>
        </NuxtLink>
      </template>

      <template #default="{ collapsed }">
        <UNavigationMenu
          :collapsed
          :items="navItems(collapsed)"
          orientation="vertical"
          class="mt-2"
        >
          <template #camera-trailing>
            <span role="img" :aria-label="WEBCAM_ON" :title="WEBCAM_ON" class="flex">
              <UIcon name="i-lucide-webcam" class="size-4 text-highlighted" />
            </span>
          </template>
        </UNavigationMenu>
      </template>

      <template #footer="{ collapsed }">
        <div class="flex w-full flex-col gap-3" :class="collapsed ? 'items-center' : ''">
          <UpdateBanner :collapsed />
          <CameraStatusChip :collapsed />
        </div>
      </template>
    </UDashboardSidebar>

    <slot />
  </UDashboardGroup>
</template>
