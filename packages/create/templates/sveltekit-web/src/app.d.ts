// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
  namespace App {
    // What every page's load returns, for the <svelte:head> in +layout.svelte.
    interface PageData {
      title: string;
      description: string;
    }

    // interface Error {}
    // interface Locals {}
    // interface PageState {}
    // interface Platform {}
  }
}

export {};
