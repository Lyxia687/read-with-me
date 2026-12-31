import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.readwithme.app',
  appName: '伴读',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
  },
};

export default config;
