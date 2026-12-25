export default defineAppConfig({
  ui: {
    colors: {
      primary: "neutral",
      neutral: "neutral",
    },
    // 12 px items plus 4 px padding
    dropdownMenu: { slots: { content: "rounded-lg" } },
    select: { slots: { content: "rounded-lg" } },
    tooltip: { slots: { content: "h-auto min-h-6 py-1 text-sm" } },
  },
});
