import { Component, type ReactNode } from 'react'
import { translate } from '../i18n/index.js'

type ErrorBoundaryState = { hasError: boolean }

/** 兜底未捕获渲染异常，避免 ArkWeb / 浏览器直接白屏且无恢复入口。 */
export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true }
  }

  override render() {
    if (!this.state.hasError) {
      return this.props.children
    }
    return (
      <div
        role="alert"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '12px',
          minHeight: '100%',
          padding: '24px',
          textAlign: 'center',
          color: 'var(--dsw-alias-label-primary)',
        }}
      >
        <p style={{ margin: 0, fontSize: '15px' }}>{translate('commonNetworkErrorToast')}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{
            padding: '8px 16px',
            borderRadius: '10px',
            border: '1px solid var(--dsw-alias-border-l2)',
            background: 'var(--dsw-alias-bg-layer-2)',
            color: 'inherit',
            cursor: 'pointer',
          }}
        >
          {translate('retry')}
        </button>
      </div>
    )
  }
}
