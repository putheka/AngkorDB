/// <reference types="vite/client" />

interface Window {
  /** The in-browser mock backend answers as if the server were gone. Set it by hand to try that. */
  mockServerDown?: boolean;
  /** The display settings of macOS that the mock tells; read when the window gets the focus. */
  mockDisplay?: {
    reduceMotion?: boolean;
    reduceTransparency?: boolean;
    increaseContrast?: boolean;
    /** `#rrggbb` */
    accentColor?: string;
  };
}
