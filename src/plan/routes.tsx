import { useLocation } from 'react-router-dom'
import Cost from './pages/Cost'
import Results from './pages/Results'
import { Handoff, Planner, Venues } from './pages/Offers'
import { Access, Order } from './pages/Account'

const PAGES: Record<string, () => JSX.Element> = { '/plan': Cost, '/plan/cost': Cost, '/plan/results': Results, '/plan/venues': Venues, '/plan/planner': Planner, '/plan/handoff': Handoff, '/plan/order': Order, '/plan/access': Access }
export default function PlanRoutes() { const P = PAGES[useLocation().pathname.replace(/\/$/, '')] ?? Cost; return <P /> }
