export type WindowControl = 'minimize' | 'toggle-maximize' | 'close'

export interface WindowControlsApi {
  run(control: WindowControl): void
  isMaximized(): Promise<boolean>
  onMaximizedChange(listener: (maximized: boolean) => void): () => void
}
