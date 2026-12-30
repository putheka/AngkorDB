/// <reference types="vite/client" />

interface Window {
  /** The in-browser mock backend answers as if the server were gone. Set it by hand to try that. */
  mockServerDown?: boolean;
}
