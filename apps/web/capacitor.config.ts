import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.vyaparvoice.app",
  appName: "VyaparVoice",
  webDir: "out",
  server: {
    androidScheme: "https",
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      backgroundColor: "#1a146b",
      style: "DARK",
    },
  },
};

export default config;
