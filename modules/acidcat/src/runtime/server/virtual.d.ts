declare module "#acid-cat/server" {
  export function getAcidCatHttp(
    event?: import("nuxt/server").RequestEvent
  ): import("./define").AcidCatServerHttpHandler | undefined;
  export function getAcidCatMcp(
    event?: import("nuxt/server").RequestEvent
  ): import("./define").AcidCatServerMcpHandler | undefined;
  export function closeAcidCatServer(): Promise<void>;
}
