// Lets `style` objects set CSS custom properties
import 'react'

declare module 'react' {
  interface CSSProperties {
    [key: `--${string}`]: string
  }
}
