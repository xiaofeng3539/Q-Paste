import React from 'react'

interface ErrorBoundaryProps {
  children: React.ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

export default class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[Q-Paste] Renderer error boundary caught:', error, info.componentStack)
  }

  render(): React.ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center gap-3 p-6 bg-zinc-50 dark:bg-zinc-950 text-zinc-800 dark:text-zinc-200 select-text">
        <div className="text-base font-semibold">页面渲染异常</div>
        <div className="max-w-md text-xs text-zinc-500 dark:text-zinc-400 text-center break-all">
          {this.state.error.message || '未知错误'}
        </div>
        <button
          type="button"
          className="px-4 py-1.5 rounded-lg text-xs font-medium text-white bg-blue-500 hover:bg-blue-600 transition-colors"
          onClick={() => window.location.reload()}
        >
          重新加载
        </button>
      </div>
    )
  }
}
