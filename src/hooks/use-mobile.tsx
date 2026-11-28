import * as React from "react"
import { ManagerWidthContext } from "./manager-width"

const MOBILE_BREAKPOINT = 768

export function useIsMobile() {
  const managerWidth = React.useContext(ManagerWidthContext)
  const hasManagerWidth = managerWidth !== undefined
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined)

  React.useEffect(() => {
    if (hasManagerWidth) return
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)
    const onChange = () => {
      setIsMobile(window.innerWidth < MOBILE_BREAKPOINT)
    }
    mql.addEventListener("change", onChange)
    setIsMobile(window.innerWidth < MOBILE_BREAKPOINT)
    return () => mql.removeEventListener("change", onChange)
  }, [hasManagerWidth])

  return managerWidth === undefined ? !!isMobile : managerWidth < MOBILE_BREAKPOINT
}
