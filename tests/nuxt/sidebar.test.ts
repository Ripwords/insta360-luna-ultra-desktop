import { mountSuspended } from "@nuxt/test-utils/runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import { UApp, UDashboardSidebarCollapse } from "#components";
import AppShell from "~/components/AppShell.vue";
import { resetCameraTransport, setCameraTransport } from "~/utils/transport";
import { makeFakeTransport } from "../helpers/fakeTransport";

const isSidebar = (key: string) => key.startsWith("luna-dashboard");

/** What an earlier launch left behind. The key ends in a generated id, so it answers for any. */
function saved(state: { size: number; collapsed: boolean }) {
  const real = window.localStorage;
  const asked = vi.fn((key: string) =>
    isSidebar(key) ? JSON.stringify(state) : real.getItem(key),
  );
  vi.spyOn(window, "localStorage", "get").mockReturnValue({
    length: 0,
    key: () => null,
    clear: () => {},
    getItem: asked,
    setItem: () => {},
    removeItem: () => {},
  });
  return asked;
}

/** Start the app on a page with the button that expands the sidebar. */
async function launch() {
  setCameraTransport(makeFakeTransport());
  const app = await mountSuspended(
    defineComponent({
      render: () => h(UApp, () => h(AppShell, () => h("main", h(UDashboardSidebarCollapse)))),
    }),
  );
  const sidebar = () => app.get("[data-slot=root][data-collapsed]");
  return {
    app,
    collapsed: () => sidebar().attributes("data-collapsed"),
    width: () => sidebar().attributes("style"),
    toggle: () => app.get("main button").trigger("click"),
  };
}

describe("the sidebar", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    resetCameraTransport();
  });

  it("starts collapsed although it was left expanded, and keeps its width", async () => {
    const asked = saved({ size: 14, collapsed: false });
    const { app, collapsed, width, toggle } = await launch();
    expect(asked.mock.calls.flat().some(isSidebar)).toBe(true);
    expect(collapsed()).toBe("true");
    await toggle();
    expect(collapsed()).toBe("false");
    expect(width()).toContain("14%");
    app.unmount();
  });
});
