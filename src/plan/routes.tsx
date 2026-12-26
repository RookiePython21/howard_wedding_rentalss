import { useLocation } from 'react-router-dom'
import Cost from './pages/Cost'
import Results from './pages/Results'
import BudgetPlanner from './pages/BudgetPlanner'
import WebsiteOffer from './pages/WebsiteOffer'
import MyPlan from './pages/MyPlan'
import { Handoff, Planner, Venues } from './pages/Offers'
import { Access, Order } from './pages/Account'

const PAGES: Record<string, () => JSX.Element> = { '/plan': Cost, '/plan/cost': Cost, '/plan/results': Results, '/plan/budget-planner': BudgetPlanner, '/plan/website': WebsiteOffer, '/plan/my-plan': MyPlan, '/plan/venues': Venues, '/plan/planner': Planner, '/plan/handoff': Handoff, '/plan/order': Order, '/plan/access': Access }
export default function PlanRoutes() { const P = PAGES[useLocation().pathname.replace(/\/$/, '')] ?? Cost; return <P /> }
