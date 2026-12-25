import { describe, expect, it } from "vitest";
import {
  controlAddresses,
  isControlPort,
  mcpAddress,
  mcpConfig,
  parseControlSettings,
} from "~/utils/localControl";

describe("local control settings", () => {
  it("stays off until someone turned it on", () => {
    const off = { enabled: false, port: 17823 };
    for (const stored of [null, "x", "[]", '{"enabled":"yes","port":80}']) {
      expect(parseControlSettings(stored)).toEqual(off);
    }
    expect(parseControlSettings('{"enabled":true,"port":18000}')).toEqual({
      enabled: true,
      port: 18000,
    });
  });

  it("takes whole ports above the reserved ones", () => {
    expect([1023, 65536, 2000.5, Number.NaN, null].some(isControlPort)).toBe(false);
    expect([1024, 65535].every(isControlPort)).toBe(true);
  });

  it("gives addresses on the port in use", () => {
    const addresses = controlAddresses(18000);
    expect(addresses.every(({ url }) => url.startsWith("http://127.0.0.1:18000/api/"))).toBe(true);
    expect(addresses.filter(({ method }) => method === "GET")).toHaveLength(1);
  });

  it("gives an MCP address, and a configuration that holds it", () => {
    expect(mcpAddress(18000)).toBe("http://127.0.0.1:18000/mcp");
    expect(JSON.parse(mcpConfig(18000))).toEqual({
      mcpServers: { "luna-ultra": { type: "http", url: mcpAddress(18000) } },
    });
  });
});
