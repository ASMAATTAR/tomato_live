'use client'

import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatInr } from '@/lib/currency'

type Role = 'customer' | 'restaurant' | 'rider' | 'admin'
type OrderStatus = 'PLACED' | 'ACCEPTED' | 'READY' | 'PICKED_UP' | 'DELIVERED' | 'CANCELLED'
type DispatchState = 'QUEUED' | 'PROCESSING' | 'OFFERED' | 'DONE' | null
type Actor = { id: string; token: string; capacity?: number }
type Offer = { offer_id: string; order_id: string }
type Order = {
  id: string
  status: OrderStatus
  total: number
  paid?: boolean
  dispatch_state?: DispatchState
  restaurant_id?: string
  rider_id?: string | null
  delivery_location?: { lat: number; lng: number }
  created_at?: number
}
type Actors = {
  customers: Actor[]
  restaurants: Actor[]
  riders: Actor[]
  admin: Actor
}
type Tracking = {
  order_id: string
  status: OrderStatus
  dispatch_state: DispatchState
  rider_location: { lat: number; lng: number } | null
  eta_seconds: number | null
}
type DelayClassification = {
  category: string
  summary: string
  secondsInStatus: number
  evidence: Record<string, number | string | null>
}

const CENTER = { lat: 12.9716, lng: 77.5946 }
const coordinateInputClass = 'mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-slate-900 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-200'

async function api(path: string, token?: string, options: RequestInit & { json?: unknown } = {}) {
  const { json, headers, ...init } = options
  const requestHeaders = new Headers(headers)
  if (json !== undefined) requestHeaders.set('Content-Type', 'application/json')
  if (token) requestHeaders.set('Authorization', `Bearer ${token}`)
  const response = await fetch(path, {
    ...init,
    headers: requestHeaders,
    ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
  })
  const data = await response.json()
  if (!response.ok) {
    throw new Error(data?.error?.message || `Request failed (${response.status})`)
  }
  return data
}

let demoWorkspaceRequest: Promise<Actors> | null = null

function loadDemoWorkspace(): Promise<Actors> {
  if (!demoWorkspaceRequest) {
    demoWorkspaceRequest = api('/api/eval/demo-workspace', undefined, { method: 'POST' })
      .catch(cause => {
        demoWorkspaceRequest = null
        throw cause
      })
  }
  return demoWorkspaceRequest
}

function statusColor(status: OrderStatus) {
  if (status === 'DELIVERED') return 'bg-emerald-100 text-emerald-800'
  if (status === 'CANCELLED') return 'bg-rose-100 text-rose-800'
  if (status === 'READY' || status === 'PICKED_UP') return 'bg-amber-100 text-amber-800'
  return 'bg-slate-100 text-slate-700'
}

function formatEta(etaSeconds: number | null | undefined, status?: OrderStatus) {
  if (status === 'DELIVERED') return 'Delivered'
  if (status === 'CANCELLED') return 'Cancelled'
  if (etaSeconds === null || etaSeconds === undefined) return status === 'READY' ? 'Waiting for rider' : 'Calculating…'
  const minutes = Math.floor(etaSeconds / 60)
  const seconds = etaSeconds % 60
  return minutes ? `${minutes}m ${String(seconds).padStart(2, '0')}s` : `${seconds}s`
}

function etaLabel(status?: OrderStatus) {
  if (status === 'READY') return 'Rider arrival'
  if (status === 'PICKED_UP') return 'Delivery ETA'
  if (status === 'DELIVERED') return 'Delivery status'
  if (status === 'CANCELLED') return 'Order status'
  return 'Estimated arrival'
}

function StatusBadge({ status }: { status: OrderStatus }) {
  return <span className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${statusColor(status)}`}>{status.replaceAll('_', ' ')}</span>
}

function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-sm ${className}`}>{children}</section>
}

export default function TomatoDashboard() {
  const [workspace, setWorkspace] = useState<Actors | null>(null)
  const [role, setRole] = useState<Role>('customer')
  const [customerId, setCustomerId] = useState('')
  const [restaurantId, setRestaurantId] = useState('')
  const [riderId, setRiderId] = useState('')
  const [orders, setOrders] = useState<Order[]>([])
  const [offers, setOffers] = useState<Offer[]>([])
  const [activeOrderId, setActiveOrderId] = useState('')
  const [tracking, setTracking] = useState<Tracking | null>(null)
  const [dispatchWorkerOnline, setDispatchWorkerOnline] = useState<boolean | null>(null)
  const [dispatchHealthError, setDispatchHealthError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [total, setTotal] = useState('24.90')
  const [deliveryLat, setDeliveryLat] = useState(String(CENTER.lat + 0.004))
  const [deliveryLng, setDeliveryLng] = useState(String(CENTER.lng + 0.004))
  const [pingLat, setPingLat] = useState(String(CENTER.lat))
  const [pingLng, setPingLng] = useState(String(CENTER.lng))
  const [sharingLocation, setSharingLocation] = useState(false)
  const [supportQuestion, setSupportQuestion] = useState('Where is my order?')
  const [supportAnswer, setSupportAnswer] = useState('')
  const [supportClassification, setSupportClassification] = useState<DelayClassification | null>(null)
  const [executionMode, setExecutionMode] = useState<'manual' | 'live'>('manual')
  const [liveSimulationRunning, setLiveSimulationRunning] = useState(false)
  const [liveSimulationPhase, setLiveSimulationPhase] = useState('')
  const [liveSimulationOrder, setLiveSimulationOrder] = useState<Order | null>(null)
  const [liveSimulationCustomerId, setLiveSimulationCustomerId] = useState('')
  const stopLiveSimulation = useRef(false)
  const liveSimulationActive = useRef(false)

  useEffect(() => {
    let cancelled = false
    async function createWorkspace() {
      try {
        const actors = await loadDemoWorkspace()
        if (cancelled) return
        setWorkspace(actors)
        setRestaurantId(actors.restaurants[0]?.id || '')
        setCustomerId(actors.customers[0]?.id || '')
        setRiderId(actors.riders[0]?.id || '')
        setNotice('Demo workspace ready. Switch roles to try the complete delivery flow.')
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : 'Could not create the demo workspace.')
      }
    }
    createWorkspace()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let alive = true
    const check = async () => {
      try {
        const result = await api('/api/dispatch/health')
        if (alive) {
          setDispatchWorkerOnline(result.online)
          setDispatchHealthError('')
        }
      } catch (cause) {
        if (alive) {
          setDispatchWorkerOnline(null)
          setDispatchHealthError(cause instanceof Error ? cause.message : 'Dispatch worker health check failed.')
        }
      }
    }
    void check()
    const interval = setInterval(check, 5000)
    return () => {
      alive = false
      clearInterval(interval)
    }
  }, [])

  const activeActor = useMemo(() => {
    if (!workspace) return null
    if (role === 'customer') return workspace.customers.find(actor => actor.id === customerId) || null
    if (role === 'restaurant') return workspace.restaurants.find(actor => actor.id === restaurantId) || null
    if (role === 'rider') return workspace.riders.find(actor => actor.id === riderId) || null
    return workspace.admin
  }, [customerId, restaurantId, riderId, role, workspace])

  const trackingOrderId = role === 'customer'
    ? activeOrderId || liveSimulationOrder?.id || ''
    : liveSimulationOrder?.id || ''
  const trackingActor = useMemo(() => {
    if (liveSimulationOrder?.id === trackingOrderId && liveSimulationCustomerId) {
      return workspace?.customers.find(actor => actor.id === liveSimulationCustomerId) || null
    }
    return role === 'customer' ? activeActor : null
  }, [activeActor, liveSimulationCustomerId, liveSimulationOrder?.id, role, trackingOrderId, workspace])

  const refreshOrders = useCallback(async () => {
    if (!activeActor) return
    const result = await api('/api/orders', activeActor.token)
    setOrders(result.orders)
  }, [activeActor])

  useEffect(() => {
    if (!activeActor) return
    let alive = true
    const load = async () => {
      try {
        const result = await api('/api/orders', activeActor.token)
        if (alive) setOrders(result.orders)
      } catch (cause) {
        if (alive) setError(cause instanceof Error ? cause.message : 'Unable to load orders.')
      }
    }
    load()
    const interval = setInterval(load, 4000)
    return () => {
      alive = false
      clearInterval(interval)
    }
  }, [activeActor])

  useEffect(() => {
    if (!activeActor || role !== 'rider' || !riderId) {
      setOffers([])
      return
    }
    let alive = true
    const load = async () => {
      try {
        const result = await api(`/api/riders/${riderId}/offers`, activeActor.token)
        if (alive) setOffers(result.offers)
      } catch (cause) {
        if (alive) setError(cause instanceof Error ? cause.message : 'Unable to load rider offers.')
      }
    }
    load()
    const interval = setInterval(load, 3000)
    return () => {
      alive = false
      clearInterval(interval)
    }
  }, [activeActor, riderId, role])

  useEffect(() => {
    if (!sharingLocation || role !== 'rider' || !activeActor || !riderId) return
    let lat = Number(pingLat)
    let lng = Number(pingLng)
    const interval = setInterval(async () => {
      lat += 0.0001
      lng += 0.0001
      setPingLat(String(lat))
      setPingLng(String(lng))
      try {
        await api(`/api/riders/${riderId}/location`, activeActor.token, {
          method: 'POST',
          json: { lat, lng },
        })
      } catch (cause) {
        setSharingLocation(false)
        setError(cause instanceof Error ? cause.message : 'Location ping failed.')
      }
    }, 5000)
    return () => clearInterval(interval)
  }, [activeActor, pingLat, pingLng, riderId, role, sharingLocation])

  useEffect(() => {
    if (!trackingActor || !trackingOrderId) {
      setTracking(null)
      return
    }
    setTracking(null)
    const trackingToken = trackingActor.token
    const orderId = trackingOrderId
    const controller = new AbortController()
    let alive = true
    async function connect() {
      try {
        const response = await fetch(`/api/orders/${orderId}/track`, {
          headers: { Authorization: `Bearer ${trackingToken}` },
          signal: controller.signal,
        })
        if (!response.ok || !response.body) {
          const data = await response.json()
          throw new Error(data?.error?.message || 'Unable to connect to live tracking.')
        }
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        while (alive) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const events = buffer.split('\n\n')
          buffer = events.pop() || ''
          for (const event of events) {
            const dataLine = event.split('\n').find(line => line.startsWith('data: '))
            if (dataLine) {
              const payload = JSON.parse(dataLine.slice(6)) as Tracking
              if (payload.order_id === orderId) setTracking(payload)
            }
          }
        }
      } catch (cause) {
        if (alive && !controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Live tracking disconnected.')
        }
      }
    }
    connect()
    return () => {
      alive = false
      controller.abort()
    }
  }, [trackingActor, trackingOrderId])

  async function runAction(action: () => Promise<void>) {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await action()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The request failed.')
    } finally {
      setBusy(false)
    }
  }

  async function createOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!workspace || !activeActor) return
    await runAction(async () => {
      const result = await api('/api/orders', activeActor.token, {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        json: {
          restaurant_id: restaurantId,
          total: Number(total),
          delivery_location: { lat: Number(deliveryLat), lng: Number(deliveryLng) },
        },
      })
      setActiveOrderId(result.id)
      setNotice(`Order ${result.id} created. Complete the mock payment to release it to the restaurant.`)
      await refreshOrders()
    })
  }

  async function payForOrder(orderId: string) {
    if (!activeActor) return
    await runAction(async () => {
      const result = await api('/api/eval/payments', activeActor.token, {
        method: 'POST',
        json: { order_id: orderId },
      })
      setNotice(`Payment verified. Order ${result.id} is now ${result.status}.`)
      await refreshOrders()
    })
  }

  async function updateStatus(orderId: string, status: OrderStatus) {
    if (!activeActor) return
    await runAction(async () => {
      const result = await api(`/api/orders/${orderId}/status`, activeActor.token, {
        method: 'POST',
        json: { status },
      })
      setNotice(`Order ${result.id} updated to ${result.status}.`)
      await refreshOrders()
    })
  }

  async function sendLocation() {
    if (!activeActor || !riderId) return
    await runAction(async () => {
      await api(`/api/riders/${riderId}/location`, activeActor.token, {
        method: 'POST',
        json: { lat: Number(pingLat), lng: Number(pingLng) },
      })
      setNotice('Rider location ping received.')
    })
  }

  async function acceptOffer(offerId: string) {
    if (!activeActor || !riderId) return
    await runAction(async () => {
      const result = await api(`/api/riders/${riderId}/offers/${offerId}/accept`, activeActor.token, { method: 'POST' })
      setNotice(`Offer accepted for order ${result.id}.`)
      const refreshed = await api(`/api/riders/${riderId}/offers`, activeActor.token)
      setOffers(refreshed.offers)
      await refreshOrders()
    })
  }

  async function askSupport() {
    if (!activeActor || !activeOrderId) return
    await runAction(async () => {
      const result = await api('/api/support/ask', activeActor.token, {
        method: 'POST',
        json: role === 'admin'
          ? { question: 'Classify delay reason for operations', order_id: activeOrderId, intent: 'classify_delay' }
          : { question: supportQuestion, order_id: activeOrderId },
      })
      setSupportAnswer(result.answer)
      setSupportClassification(result.delay_classification || null)
    })
  }

  async function startLiveSimulation() {
    if (!workspace || liveSimulationActive.current) return
    const customer = workspace.customers.find(actor => actor.id === customerId) || workspace.customers[0]
    const restaurant = workspace.restaurants.find(actor => actor.id === restaurantId) || workspace.restaurants[0]
    const orderTotal = Number(total)
    const destination = { lat: Number(deliveryLat), lng: Number(deliveryLng) }
    if (!customer || !restaurant || !workspace.riders.length) {
      setError('The demo workspace needs at least one customer, restaurant, and rider.')
      return
    }
    if (!Number.isFinite(orderTotal) || orderTotal <= 0 ||
        !Number.isFinite(destination.lat) || destination.lat < -90 || destination.lat > 90 ||
        !Number.isFinite(destination.lng) || destination.lng < -180 || destination.lng > 180) {
      setError('Enter a valid order total and delivery location before starting the live run.')
      return
    }

    liveSimulationActive.current = true
    stopLiveSimulation.current = false
    setExecutionMode('live')
    setLiveSimulationRunning(true)
    setLiveSimulationPhase('Checking dispatch worker…')
    setLiveSimulationCustomerId(customer.id)
    setError('')
    setNotice('')
    let liveOrderId = ''
    let liveStatus: OrderStatus = 'PLACED'

    const pause = async (duration: number) => {
      const deadline = Date.now() + duration
      while (!stopLiveSimulation.current && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, Math.min(250, deadline - Date.now())))
      }
    }

    try {
      const workerHealth = await api('/api/dispatch/health')
      if (!workerHealth.online) {
        throw new Error('Dispatch worker is offline. Start `npm run worker:dispatch` in another terminal, then retry.')
      }
      setLiveSimulationPhase('Creating a customer order…')
      const created = await api('/api/orders', customer.token, {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        json: {
          restaurant_id: restaurant.id,
          total: orderTotal,
          pickup_location: CENTER,
          delivery_location: destination,
        },
      })
      liveOrderId = created.id
      setActiveOrderId(liveOrderId)
      setLiveSimulationOrder({
        id: liveOrderId,
        status: 'PLACED',
        total: orderTotal,
        rider_id: null,
        delivery_location: destination,
      })

      setLiveSimulationPhase('Verifying mock payment…')
      await api('/api/eval/payments', customer.token, {
        method: 'POST',
        json: { order_id: liveOrderId },
      })
      liveStatus = 'ACCEPTED'
      setLiveSimulationOrder(order => order ? { ...order, status: liveStatus } : order)

      setLiveSimulationPhase('Restaurant preparing the paid order…')
      await api(`/api/orders/${liveOrderId}/status`, restaurant.token, {
        method: 'POST',
        json: { status: 'READY' },
      })
      liveStatus = 'READY'
      setLiveSimulationOrder(order => order ? { ...order, status: liveStatus } : order)
      setLiveSimulationPhase('Order ready · dispatch worker finding the nearest rider…')

      let assignedRider: Actor | null = null
      const dispatchDeadline = Date.now() + 60_000
      let lastLocationPing = 0
      let movementTick = 0
      while (!stopLiveSimulation.current && Date.now() < dispatchDeadline && !assignedRider) {
        if (Date.now() - lastLocationPing >= 5_000) {
          movementTick++
          await Promise.all(workspace.riders.map((rider, index) => {
            const angle = movementTick * 0.35 + index * Math.PI * 2 / workspace.riders.length
            return api(`/api/riders/${rider.id}/location`, rider.token, {
              method: 'POST',
              json: {
                lat: CENTER.lat + Math.sin(angle) * 0.001,
                lng: CENTER.lng + Math.cos(angle) * 0.001,
              },
            })
          }))
          lastLocationPing = Date.now()
        }

        const offersByRider = await Promise.all(workspace.riders.map(async rider => ({
          rider,
          offers: (await api(`/api/riders/${rider.id}/offers`, rider.token)).offers as Offer[],
        })))
        for (const { rider, offers: riderOffers } of offersByRider) {
          const offer = riderOffers.find(item => item.order_id === liveOrderId)
          if (!offer) continue
          await api(`/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, rider.token, { method: 'POST' })
          assignedRider = rider
          break
        }
        if (!assignedRider) {
          setLiveSimulationPhase('Order ready · waiting for the dispatch worker to offer a nearby rider…')
          await pause(1_000)
        }
      }
      if (stopLiveSimulation.current) {
        setLiveSimulationPhase(`Paused at ${liveStatus.replaceAll('_', ' ')} · the current order is left available for manual actions.`)
        return
      }
      if (!assignedRider) throw new Error('No rider offer arrived within 60 seconds. The order remains available in manual mode.')

      const deliveryRider = assignedRider
      setLiveSimulationOrder(order => order ? { ...order, rider_id: deliveryRider.id } : order)
      setLiveSimulationPhase('Rider accepted the offer · arriving at the restaurant…')
      await api(`/api/riders/${deliveryRider.id}/location`, deliveryRider.token, {
        method: 'POST',
        json: CENTER,
      })
      await api(`/api/orders/${liveOrderId}/status`, deliveryRider.token, {
        method: 'POST',
        json: { status: 'PICKED_UP' },
      })
      liveStatus = 'PICKED_UP'
      setLiveSimulationOrder(order => order ? { ...order, status: liveStatus } : order)

      for (let step = 1; step <= 5; step++) {
        if (stopLiveSimulation.current) break
        const progress = step / 5
        await api(`/api/riders/${deliveryRider.id}/location`, deliveryRider.token, {
          method: 'POST',
          json: {
            lat: CENTER.lat + (destination.lat - CENTER.lat) * progress,
            lng: CENTER.lng + (destination.lng - CENTER.lng) * progress,
          },
        })
        setLiveSimulationPhase(`Picked up · rider en route to the customer (${step}/5 live location updates)…`)
        await pause(5_000)
      }
      if (stopLiveSimulation.current) {
        setLiveSimulationPhase('Paused during delivery · resume this order with the rider controls.')
        return
      }

      await api(`/api/orders/${liveOrderId}/status`, deliveryRider.token, {
        method: 'POST',
        json: { status: 'DELIVERED' },
      })
      liveStatus = 'DELIVERED'
      setLiveSimulationOrder(order => order ? { ...order, status: liveStatus } : order)
      setLiveSimulationPhase('Delivered · live run complete.')
      setNotice(`Live delivery ${liveOrderId} completed successfully.`)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'The live delivery run failed.'
      setError(message)
      setLiveSimulationPhase(liveOrderId
        ? `Stopped at ${liveStatus.replaceAll('_', ' ')} · ${message}`
        : message)
    } finally {
      liveSimulationActive.current = false
      setLiveSimulationRunning(false)
    }
  }

  const countByStatus = (status: OrderStatus) => orders.filter(order => order.status === status).length
  const ordersWithPendingOffers = orders.filter(order => order.status === 'READY' && order.dispatch_state === 'OFFERED').length
  const ordersAwaitingDispatch = orders.filter(order =>
    order.status === 'READY' && order.dispatch_state !== 'OFFERED',
  ).length
  const visibleOfferCount = role === 'rider' ? offers.length : ordersWithPendingOffers
  const dispatchPulse = [
    { key: 'placed', label: 'Awaiting payment', color: 'bg-slate-400', count: countByStatus('PLACED') },
    { key: 'accepted', label: 'Restaurant preparing', color: 'bg-blue-500', count: countByStatus('ACCEPTED') },
    { key: 'dispatching', label: 'Finding a rider', color: 'bg-orange-500', count: ordersAwaitingDispatch },
    { key: 'offered', label: 'Offer awaiting acceptance', color: 'bg-fuchsia-500', count: ordersWithPendingOffers },
    { key: 'picked-up', label: 'On the way', color: 'bg-violet-500', count: countByStatus('PICKED_UP') },
    { key: 'delivered', label: 'Completed', color: 'bg-emerald-500', count: countByStatus('DELIVERED') },
  ]
  const selectedOrder = orders.find(order => order.id === activeOrderId)
  const selectedDispatchState = tracking?.dispatch_state ?? selectedOrder?.dispatch_state
  const trackingStatus = tracking?.status || selectedOrder?.status
  const liveTracking = tracking?.order_id === liveSimulationOrder?.id ? tracking : null
  const liveTrackingStatus = liveTracking?.status || liveSimulationOrder?.status

  return (
    <div className="min-h-[calc(100vh-80px)] bg-slate-100 text-slate-900">
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-7 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-orange-600">Tomato Live / Dispatch center</p>
            <h1 className="mt-2 text-3xl font-bold normal-case tracking-tight text-slate-950 sm:text-4xl">Delivery operations</h1>
            <p className="mt-2 max-w-2xl text-slate-600">Create an order, hand it off to the nearest available rider, and follow every status update live.</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <div className="flex items-center gap-2">
              <span className={`h-2.5 w-2.5 rounded-full ${workspace ? 'bg-emerald-500' : 'animate-pulse bg-amber-500'}`} />
              <span className="text-sm font-medium text-slate-600">{workspace ? 'Demo workspace online' : 'Connecting to demo workspace'}</span>
            </div>
            <div className="flex items-center gap-2" title={dispatchHealthError || undefined}>
              <span className={`h-2.5 w-2.5 rounded-full ${dispatchWorkerOnline === true ? 'bg-emerald-500' : dispatchWorkerOnline === false ? 'bg-rose-500' : 'animate-pulse bg-amber-500'}`} />
              <span className="text-sm font-medium text-slate-600">
                {dispatchHealthError ? 'Dispatch status unavailable' : dispatchWorkerOnline === null ? 'Checking dispatch worker' : dispatchWorkerOnline ? 'Dispatch worker online' : 'Dispatch worker offline'}
              </span>
            </div>
          </div>
        </div>

        {dispatchWorkerOnline === false && (
          <div role="alert" className="mb-5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            READY orders will not receive offers until the dispatch worker is running. Start <code>npm run worker:dispatch</code> in a second terminal. An offer becomes an assignment only after a rider accepts it.
          </div>
        )}
        {dispatchHealthError && (
          <div role="alert" className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            Could not verify dispatch worker status: {dispatchHealthError}
          </div>
        )}

        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ['Active orders', orders.filter(order => !['DELIVERED', 'CANCELLED'].includes(order.status)).length, 'All current work'],
            ['Awaiting dispatch', ordersAwaitingDispatch, 'Ready; searching for a rider'],
            ['Rider offers', visibleOfferCount, role === 'rider' ? 'For the selected rider' : 'Awaiting rider acceptance'],
            ['Delivered', countByStatus('DELIVERED'), 'Completed orders'],
          ].map(([label, value, caption]) => (
            <Panel key={String(label)} className="p-4">
              <p className="text-sm text-slate-500">{label}</p>
              <p className="mt-2 text-3xl font-bold">{value}</p>
              <p className="mt-1 text-xs text-slate-500">{caption}</p>
            </Panel>
          ))}
        </div>

        <Panel className="mb-5 border-orange-200">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-orange-600">Workflow mode</p>
              <h2 className="mt-1 text-lg font-bold">{executionMode === 'manual' ? 'Manual controls' : 'Live delivery simulation'}</h2>
              <p className="mt-1 max-w-3xl text-sm text-slate-600">
                Manual mode keeps each role action under your control. Live mode runs one order through payment, restaurant preparation, real dispatch, pickup, moving rider pings, and delivery.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={executionMode === 'manual'}
                onClick={() => {
                  setExecutionMode('manual')
                  if (liveSimulationActive.current) {
                    stopLiveSimulation.current = true
                    setLiveSimulationPhase('Stop requested · finishing the current step…')
                  }
                }}
                className={`rounded-xl px-4 py-2.5 text-sm font-semibold ${executionMode === 'manual' ? 'bg-slate-950 text-white' : 'border border-slate-300 bg-white text-slate-700'}`}
              >
                Manual mode
              </button>
              <button
                type="button"
                aria-pressed={executionMode === 'live'}
                onClick={() => setExecutionMode('live')}
                className={`rounded-xl px-4 py-2.5 text-sm font-semibold ${executionMode === 'live' ? 'bg-orange-500 text-white' : 'border border-slate-300 bg-white text-slate-700'}`}
              >
                Live mode
              </button>
              {executionMode === 'live' && (
                <button
                  type="button"
                  disabled={!workspace && !liveSimulationRunning}
                  onClick={() => {
                    if (liveSimulationRunning) {
                      stopLiveSimulation.current = true
                      setLiveSimulationPhase('Stop requested · finishing the current step…')
                    } else {
                      void startLiveSimulation()
                    }
                  }}
                  className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {liveSimulationRunning ? 'Stop live run' : liveSimulationOrder ? 'Run another order' : 'Start live order'}
                </button>
              )}
            </div>
          </div>
        </Panel>

        {liveSimulationOrder && (
          <Panel className="mb-5 border-sky-200 bg-sky-50/50">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold">Live delivery run</h2>
                <p className="mt-1 text-sm text-slate-600">{liveSimulationPhase || 'Ready to start.'}</p>
              </div>
              {liveTrackingStatus && <StatusBadge status={liveTrackingStatus} />}
            </div>
            {role !== 'customer' && (
              <div className="mt-4">
                <TrackingMap
                  riderLocation={liveTracking?.rider_location || null}
                  destination={liveSimulationOrder.delivery_location}
                  status={liveTrackingStatus}
                  dispatchState={liveTracking?.dispatch_state}
                  riderAssigned={Boolean(liveSimulationOrder.rider_id)}
                />
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-sky-100 bg-white p-3">
                <p className="text-xs text-slate-500">Order</p>
                <p className="mt-1 break-all text-sm font-semibold">{liveSimulationOrder.id}</p>
              </div>
              <div className="rounded-xl border border-sky-100 bg-white p-3">
                <p className="text-xs text-slate-500">{etaLabel(liveTrackingStatus)}</p>
                <p className="mt-1 text-sm font-semibold">{formatEta(liveTracking?.eta_seconds, liveTrackingStatus)}</p>
              </div>
              <div className="rounded-xl border border-sky-100 bg-white p-3">
                <p className="text-xs text-slate-500">Rider position</p>
                <p className="mt-1 text-sm font-semibold">
                  {liveTracking?.rider_location
                    ? `${liveTracking.rider_location.lat.toFixed(5)}, ${liveTracking.rider_location.lng.toFixed(5)}`
                    : liveTrackingStatus === 'DELIVERED'
                      ? 'Delivered'
                      : liveTrackingStatus === 'CANCELLED'
                        ? 'Order cancelled'
                        : liveSimulationOrder.rider_id
                          ? 'Rider location unavailable'
                          : 'Waiting for rider assignment'}
                </p>
              </div>
            </div>
          </Panel>
        )}

        <div className="mb-5 flex flex-wrap gap-2">
          {([
            ['customer', 'Customer'],
            ['restaurant', 'Restaurant'],
            ['rider', 'Rider'],
            ['admin', 'Operations'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => { setRole(key); setActiveOrderId(liveSimulationOrder?.id || ''); setError(''); setNotice(''); setSupportAnswer(''); setSupportClassification(null) }}
              className={`rounded-full px-5 py-2.5 text-sm font-semibold transition ${role === key ? 'bg-slate-950 text-white shadow' : 'border border-slate-300 bg-white text-slate-600 hover:border-slate-500'}`}
            >
              {label}
            </button>
          ))}
          {role !== 'admin' && workspace && (
            <select
              aria-label={`Select ${role}`}
              className="ml-auto min-w-52 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
              value={role === 'customer' ? customerId : role === 'restaurant' ? restaurantId : riderId}
              onChange={event => {
                setActiveOrderId('')
                if (role === 'customer') setCustomerId(event.target.value)
                if (role === 'restaurant') setRestaurantId(event.target.value)
                if (role === 'rider') setRiderId(event.target.value)
              }}
            >
              {(role === 'customer' ? workspace.customers : role === 'restaurant' ? workspace.restaurants : workspace.riders).map((actor, index) => (
                <option key={actor.id} value={actor.id}>{role[0].toUpperCase() + role.slice(1)} {index + 1}</option>
              ))}
            </select>
          )}
        </div>

        {error && (
          <div role="alert" className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            <strong className="font-semibold">Action needed: </strong>{error}
            {error.toLowerCase().includes('disabled') && <span> Set <code>ENABLE_EVAL_ACTORS=true</code> and restart the app.</span>}
          </div>
        )}
        {notice && <p role="status" className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(320px,0.9fr)]">
          <div className="space-y-5">
            {role === 'customer' && (
              <>
                <Panel>
                  <div className="mb-5 flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-bold">Place a delivery order</h2>
                      <p className="mt-1 text-sm text-slate-500">Payment is verified before the restaurant receives the order.</p>
                    </div>
                    <span className="rounded-lg bg-orange-50 px-3 py-1.5 text-xs font-semibold text-orange-700">CUSTOMER</span>
                  </div>
                  <form onSubmit={createOrder} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <label className="text-sm font-medium text-slate-700">
                      Restaurant
                      <select required value={restaurantId} onChange={event => setRestaurantId(event.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5">
                        {workspace?.restaurants.map((restaurant, index) => <option key={restaurant.id} value={restaurant.id}>Restaurant {index + 1}</option>)}
                      </select>
                    </label>
                    <label className="text-sm font-medium text-slate-700">
                      Order total
                      <span className="mt-1.5 flex rounded-xl border border-slate-300 bg-white px-3">
                        <span className="py-2.5 text-slate-500">₹</span>
                        <input required min="0.01" step="0.01" type="number" value={total} onChange={event => setTotal(event.target.value)} className="w-full bg-transparent px-2 py-2.5 outline-none" />
                      </span>
                    </label>
                    <label className="text-sm font-medium text-slate-700">
                      Delivery latitude
                      <input required type="number" step="any" min="-90" max="90" value={deliveryLat} onChange={event => setDeliveryLat(event.target.value)} className={coordinateInputClass} style={{ colorScheme: 'light' }} />
                    </label>
                    <label className="text-sm font-medium text-slate-700">
                      Delivery longitude
                      <input required type="number" step="any" min="-180" max="180" value={deliveryLng} onChange={event => setDeliveryLng(event.target.value)} className={coordinateInputClass} style={{ colorScheme: 'light' }} />
                    </label>
                    <button disabled={!workspace || busy} className="rounded-xl bg-orange-500 px-4 py-3 font-semibold text-white transition hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50 sm:col-span-2">
                      {busy ? 'Working…' : 'Create order'}
                    </button>
                  </form>
                </Panel>

                <Panel>
                  <div className="mb-4 flex items-start justify-between gap-4">
                    <div>
                      <h2 className="text-lg font-bold">Your delivery</h2>
                      <p className="mt-1 text-sm text-slate-500">{selectedOrder ? selectedOrder.id : 'Select an order to see its live journey.'}</p>
                    </div>
                    {selectedOrder && <StatusBadge status={tracking?.status || selectedOrder.status} />}
                  </div>
                  {selectedOrder ? (
                    <div>
                      <TrackingMap
                        riderLocation={tracking?.rider_location || null}
                        destination={selectedOrder.delivery_location}
                        status={trackingStatus}
                        dispatchState={selectedDispatchState}
                        riderAssigned={Boolean(selectedOrder.rider_id)}
                      />
                      {trackingStatus === 'READY' && selectedDispatchState === 'OFFERED' && (
                        <p className="mb-4 rounded-xl border border-fuchsia-200 bg-fuchsia-50 px-4 py-3 text-sm text-fuchsia-900">
                          A rider offer has been sent. The order is assigned only after that rider accepts; in manual mode, select the rider who received the offer in the Rider tab.
                        </p>
                      )}
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        {['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED'].map((step, index) => {
                          const statuses = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED']
                          const activeIndex = statuses.indexOf(tracking?.status || selectedOrder.status)
                          const complete = activeIndex >= index
                          return (
                            <div key={step} className={`rounded-xl p-3 ${complete ? 'bg-orange-50 text-orange-800' : 'bg-slate-50 text-slate-400'}`}>
                              <p className="text-[11px] font-semibold">{String(index + 1).padStart(2, '0')}</p>
                              <p className="mt-1 text-xs font-bold">{step.replace('_', ' ')}</p>
                            </div>
                          )
                        })}
                      </div>
                      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div className="rounded-xl border border-slate-200 p-4">
                          <p className="text-xs text-slate-500">Rider location</p>
                          <p className="mt-1 font-semibold">
                            {tracking?.rider_location
                              ? `${tracking.rider_location.lat.toFixed(5)}, ${tracking.rider_location.lng.toFixed(5)}`
                              : trackingStatus === 'DELIVERED'
                                ? 'Delivered'
                                : trackingStatus === 'CANCELLED'
                                  ? 'Order cancelled'
                                  : selectedOrder.rider_id
                                    ? 'Rider location unavailable'
                                    : 'Waiting for rider'}
                          </p>
                        </div>
                        <div className="rounded-xl border border-slate-200 p-4">
                          <p className="text-xs text-slate-500">{etaLabel(trackingStatus)}</p>
                          <p className="mt-1 font-semibold">{formatEta(tracking?.eta_seconds, trackingStatus)}</p>
                        </div>
                        <div className="rounded-xl border border-slate-200 p-4">
                          <p className="text-xs text-slate-500">Order total</p>
                          <p className="mt-1 font-semibold">{formatInr(selectedOrder.total)}</p>
                        </div>
                      </div>
                      {selectedOrder.status === 'PLACED' && (
                        <button disabled={busy} onClick={() => payForOrder(selectedOrder.id)} className="mt-4 rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                          {busy ? 'Verifying…' : 'Simulate signed payment'}
                        </button>
                      )}
                      {['PLACED', 'ACCEPTED', 'READY'].includes(selectedOrder.status) && (
                        <button disabled={busy} onClick={() => updateStatus(selectedOrder.id, 'CANCELLED')} className="ml-2 mt-4 rounded-xl border border-rose-200 px-4 py-2.5 text-sm font-semibold text-rose-700 disabled:opacity-50">
                          Cancel order
                        </button>
                      )}
                      <div className="mt-5 border-t border-slate-200 pt-4">
                        <h3 className="text-sm font-bold">Ask about this order</h3>
                        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                          <input value={supportQuestion} onChange={event => setSupportQuestion(event.target.value)} className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm" aria-label="Ask about this order" />
                          <button disabled={busy || !supportQuestion.trim()} onClick={askSupport} className="rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Ask support</button>
                        </div>
                        {supportAnswer && <p role="status" className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{supportAnswer}</p>}
                      </div>
                    </div>
                  ) : <p className="rounded-xl bg-slate-50 p-5 text-sm text-slate-500">Create an order to start a delivery timeline.</p>}
                </Panel>
              </>
            )}

            {role === 'restaurant' && (
              <Panel>
                <div className="mb-5 flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-bold">Restaurant order queue</h2>
                    <p className="mt-1 text-sm text-slate-500">Only paid orders reach your preparation queue.</p>
                  </div>
                  <span className="rounded-lg bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-700">RESTAURANT</span>
                </div>
                <OrderList orders={orders} empty="No paid orders are waiting. Create a customer order and complete its mock payment." actionLabel="Mark ready" actionStatus="READY" actorRole={role} onAction={updateStatus} busy={busy} />
              </Panel>
            )}

            {role === 'rider' && (
              <>
                <Panel>
                  <div className="mb-5 flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-bold">Rider availability</h2>
                      <p className="mt-1 text-sm text-slate-500">Send a location ping to stay online and eligible for dispatch.</p>
                    </div>
                    <span className="rounded-lg bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-700">RIDER · CAPACITY {activeActor?.capacity || 2}</span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto]">
                    <label className="text-sm font-medium text-slate-700">Latitude<input type="number" step="any" value={pingLat} onChange={event => setPingLat(event.target.value)} className={coordinateInputClass} style={{ colorScheme: 'light' }} /></label>
                    <label className="text-sm font-medium text-slate-700">Longitude<input type="number" step="any" value={pingLng} onChange={event => setPingLng(event.target.value)} className={coordinateInputClass} style={{ colorScheme: 'light' }} /></label>
                    <button disabled={busy} onClick={sendLocation} className="self-end rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Send location ping</button>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-4">
                    <div><p className="text-sm font-semibold">Location simulator</p><p className="mt-1 text-xs text-slate-500">Sends a moving rider ping every 5 seconds.</p></div>
                    <button type="button" onClick={() => setSharingLocation(value => !value)} className={`rounded-xl px-4 py-2.5 text-sm font-semibold ${sharingLocation ? 'bg-rose-100 text-rose-700' : 'bg-emerald-600 text-white'}`}>
                      {sharingLocation ? 'Stop location sharing' : 'Start simulated ride'}
                    </button>
                  </div>
                </Panel>
                <Panel>
                  <div className="mb-4 flex items-center justify-between">
                    <div><h2 className="text-lg font-bold">Delivery offers</h2><p className="mt-1 text-sm text-slate-500">Offers expire after 30 seconds.</p></div>
                    <span className="rounded-full bg-orange-100 px-3 py-1 text-xs font-semibold text-orange-800">{offers.length} pending</span>
                  </div>
                  {offers.length ? <div className="space-y-3">
                    {offers.map(offer => <div key={offer.offer_id} className="flex flex-col gap-3 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div><p className="font-semibold">Order {offer.order_id}</p><p className="mt-1 text-xs text-slate-500">Offer {offer.offer_id}</p></div>
                      <button disabled={busy} onClick={() => acceptOffer(offer.offer_id)} className="rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50">Accept delivery</button>
                    </div>)}
                  </div> : <p className="rounded-xl bg-slate-50 p-5 text-sm text-slate-500">No offer for this rider. Offers go to one rider at a time; use the rider selector to check other riders. If nobody receives an offer, confirm the dispatch worker is online and riders have sent a location ping within the last 60 seconds.</p>}
                </Panel>
                <Panel>
                  <h2 className="mb-4 text-lg font-bold">My deliveries</h2>
                  <OrderList orders={orders} empty="Accepted delivery offers appear here." actionLabel="" actionStatus="PICKED_UP" actorRole={role} onAction={updateStatus} busy={busy} />
                </Panel>
              </>
            )}

            {role === 'admin' && (
              <Panel>
                <div className="mb-5 flex items-center justify-between">
                  <div><h2 className="text-lg font-bold">City-wide order monitor</h2><p className="mt-1 text-sm text-slate-500">Read-only operational view across all customer and restaurant orders.</p></div>
                  <span className="rounded-lg bg-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700">OPERATIONS</span>
                </div>
                <OrderList orders={orders} empty="No orders yet. Create one in the customer workspace." actionLabel="" actionStatus="READY" actorRole={role} onAction={updateStatus} busy={busy} />
              </Panel>
            )}
          </div>

          <aside className="space-y-5">
            <Panel>
              <h2 className="text-lg font-bold">Dispatch pulse</h2>
              <p className="mt-1 text-sm text-slate-500">Order state and rider capacity at a glance.</p>
              <div className="mt-5 space-y-4">
                {dispatchPulse.map(({ key, label, color, count }) => (
                  <div key={key} className="flex items-center justify-between">
                    <div className="flex items-center gap-3"><span className={`h-2.5 w-2.5 rounded-full ${color}`} /><span className="text-sm font-medium">{label}</span></div>
                    <span className="text-sm font-bold">{count}</span>
                  </div>
                ))}
              </div>
            </Panel>
            <Panel>
              <div className="flex items-start justify-between">
                <div><h2 className="text-lg font-bold">Recent orders</h2><p className="mt-1 text-sm text-slate-500">Refreshes automatically</p></div>
                <button onClick={() => runAction(refreshOrders)} disabled={busy || !activeActor} className="text-sm font-semibold text-orange-600 hover:text-orange-700 disabled:opacity-50">Refresh</button>
              </div>
              <div className="mt-4 space-y-3">
                {orders.slice(0, 5).map(order => (
                  <button key={order.id} onClick={() => { setActiveOrderId(order.id); setSupportAnswer(''); setSupportClassification(null) }} className={`flex w-full items-center justify-between gap-2 rounded-xl border p-3 text-left transition ${activeOrderId === order.id ? 'border-orange-300 bg-orange-50' : 'border-slate-200 hover:bg-slate-50'}`}>
                    <span className="min-w-0"><span className="block truncate text-sm font-semibold">{order.id}</span><span className="mt-1 block text-xs text-slate-500">{formatInr(order.total)}</span></span>
                    <StatusBadge status={order.status} />
                  </button>
                ))}
                {!orders.length && <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">{workspace ? 'No orders for this role yet.' : 'Waiting for the demo workspace…'}</p>}
              </div>
            </Panel>
            {role === 'admin' && (
              <Panel>
                <h2 className="text-lg font-bold">Ops delay classification</h2>
                <p className="mt-1 text-sm text-slate-500">
                  {activeOrderId ? `Using live data for ${activeOrderId}.` : 'Select an order from Recent orders first.'}
                </p>
                <button
                  disabled={busy || !activeOrderId}
                  onClick={askSupport}
                  className="mt-4 rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
                >
                  Classify selected order
                </button>
                {supportAnswer && <p role="status" className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{supportAnswer}</p>}
                {supportClassification && (
                  <dl className="mt-3 space-y-2 rounded-xl border border-slate-200 p-3 text-sm">
                    <div className="flex justify-between gap-3"><dt className="text-slate-500">Reason</dt><dd className="font-semibold">{supportClassification.category}</dd></div>
                    <div className="flex justify-between gap-3"><dt className="text-slate-500">Time in status</dt><dd>{supportClassification.secondsInStatus}s</dd></div>
                    <dt className="pt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Evidence</dt>
                    {Object.entries(supportClassification.evidence).map(([key, value]) => (
                      <div key={key} className="flex justify-between gap-3"><dt className="text-slate-500">{key.replaceAll('_', ' ')}</dt><dd>{value ?? 'n/a'}</dd></div>
                    ))}
                  </dl>
                )}
              </Panel>
            )}
            <Panel className="border-orange-200 bg-orange-50/70">
              <p className="text-sm font-bold text-orange-950">Live delivery flow</p>
              <p className="mt-2 text-sm leading-6 text-orange-900/80">Paid → accepted → ready → nearest rider offer → picked up → delivered. Rider location and customer ETA update through the live tracking stream.</p>
            </Panel>
          </aside>
        </div>
      </div>
    </div>
  )
}

function OrderList({
  orders,
  empty,
  actionLabel,
  actionStatus,
  actorRole,
  onAction,
  busy,
}: {
  orders: Order[]
  empty: string
  actionLabel: string
  actionStatus: OrderStatus
  actorRole: Role
  onAction: (orderId: string, status: OrderStatus) => void
  busy: boolean
}) {
  if (!orders.length) return <p className="rounded-xl bg-slate-50 p-5 text-sm text-slate-500">{empty}</p>
  return (
    <div className="space-y-3">
      {orders.map(order => {
        const canPrepare = actorRole === 'restaurant' && order.status === 'ACCEPTED'
        const canPickup = actorRole === 'rider' && order.status === 'READY' && order.rider_id !== null && order.rider_id !== undefined
        const canDeliver = actorRole === 'rider' && order.status === 'PICKED_UP'
        const canCancel = ['customer', 'restaurant'].includes(actorRole) && ['PLACED', 'ACCEPTED', 'READY'].includes(order.status)
        const allowed = canPrepare || canPickup || canDeliver
        const nextStatus = canPrepare ? 'READY' : canPickup ? 'PICKED_UP' : 'DELIVERED'
        return (
          <div key={order.id} className="flex flex-col gap-3 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="truncate font-semibold">{order.id}</p>
              <p className="mt-1 text-sm text-slate-500">{formatInr(order.total)}{order.paid ? ' · Paid' : ' · Payment pending'}</p>
            </div>
            <div className="flex items-center gap-2">
              <StatusBadge status={order.status} />
              {allowed && <button disabled={busy} onClick={() => onAction(order.id, nextStatus)} className="rounded-lg bg-slate-950 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{canPrepare ? actionLabel : canPickup ? 'Confirm pickup' : 'Mark delivered'}</button>}
              {canCancel && <button disabled={busy} onClick={() => onAction(order.id, 'CANCELLED')} className="rounded-lg border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700 disabled:opacity-50">Cancel</button>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function TrackingMap({
  riderLocation,
  destination,
  status,
  dispatchState,
  riderAssigned,
}: {
  riderLocation: Tracking['rider_location']
  destination?: Order['delivery_location']
  status?: OrderStatus
  dispatchState?: DispatchState
  riderAssigned: boolean
}) {
  const pickup = CENTER
  const target = destination || { lat: CENTER.lat + 0.004, lng: CENTER.lng + 0.004 }
  const point = (location: { lat: number; lng: number }) => ({
    x: Math.max(12, Math.min(88, 50 + (location.lng - CENTER.lng) * 3000)),
    y: Math.max(12, Math.min(88, 50 - (location.lat - CENTER.lat) * 3000)),
  })
  const startPoint = point(pickup)
  const endPoint = point(target)
  const riderPoint = riderLocation ? point(riderLocation) : null
  const activeTargetPoint = status === 'READY' ? startPoint : endPoint

  return (
    <div className="relative mb-4 overflow-hidden rounded-xl border border-slate-200 bg-[#eef2ed]">
      <svg viewBox="0 0 100 100" role="img" aria-label="Live delivery route map" className="h-48 w-full sm:h-56">
        <defs>
          <pattern id="map-grid" width="12" height="12" patternUnits="userSpaceOnUse">
            <path d="M 12 0 L 0 0 0 12" fill="none" stroke="#d7dfd6" strokeWidth="0.45" />
          </pattern>
        </defs>
        <rect width="100" height="100" fill="url(#map-grid)" />
        <path d="M-5 26 C25 22 42 34 105 20 M-5 73 C28 81 62 65 105 78 M28 -5 C21 25 38 47 27 105 M73 -5 C79 29 63 58 79 105" fill="none" stroke="#fff" strokeWidth="3" />
        <path d={`M ${startPoint.x} ${startPoint.y} Q ${(startPoint.x + endPoint.x) / 2} ${Math.min(startPoint.y, endPoint.y) - 12} ${endPoint.x} ${endPoint.y}`} fill="none" stroke="#f97316" strokeDasharray={riderPoint ? undefined : '2 2'} strokeWidth="1.5" />
        {riderPoint && ['READY', 'PICKED_UP'].includes(status || '') && (
          <path
            d={`M ${riderPoint.x} ${riderPoint.y} Q ${(riderPoint.x + activeTargetPoint.x) / 2} ${(riderPoint.y + activeTargetPoint.y) / 2 - 8} ${activeTargetPoint.x} ${activeTargetPoint.y}`}
            fill="none"
            stroke="#2563eb"
            strokeDasharray="2 1.5"
            strokeWidth="1.2"
          />
        )}
        <circle cx={startPoint.x} cy={startPoint.y} r="3.5" fill="#334155" stroke="white" strokeWidth="1.5" />
        <circle cx={endPoint.x} cy={endPoint.y} r="3.5" fill="#f97316" stroke="white" strokeWidth="1.5" />
        {riderPoint && <g>
          <circle cx={riderPoint.x} cy={riderPoint.y} r="6" fill="#2563eb" opacity="0.18" />
          <circle cx={riderPoint.x} cy={riderPoint.y} r="3.5" fill="#2563eb" stroke="white" strokeWidth="1.5" />
        </g>}
      </svg>
      <div className="absolute bottom-3 left-3 flex flex-wrap gap-2">
        <span className="rounded-full bg-white/95 px-3 py-1 text-xs font-semibold text-slate-700 shadow-sm">Restaurant</span>
        {riderPoint && <span className="rounded-full bg-white/95 px-3 py-1 text-xs font-semibold text-blue-700 shadow-sm">Rider live</span>}
        <span className="rounded-full bg-white/95 px-3 py-1 text-xs font-semibold text-orange-700 shadow-sm">Delivery address</span>
      </div>
      {status === 'PICKED_UP' && riderPoint && (
        <span className="absolute right-3 top-3 rounded-full bg-blue-600 px-3 py-1 text-xs font-semibold text-white shadow-sm">Rider en route</span>
      )}
      {status === 'READY' && riderPoint && (
        <span className="absolute right-3 top-3 rounded-full bg-blue-600 px-3 py-1 text-xs font-semibold text-white shadow-sm">Rider heading to pickup</span>
      )}
      {!riderPoint && <span className="absolute right-3 top-3 rounded-full bg-white/95 px-3 py-1 text-xs font-medium text-slate-500">
        {status === 'DELIVERED'
          ? 'Order delivered'
          : status === 'CANCELLED'
            ? 'Order cancelled'
            : status === 'READY' && dispatchState === 'OFFERED'
              ? 'Offer sent · waiting for acceptance'
              : status === 'READY' && (dispatchState === 'QUEUED' || dispatchState === 'PROCESSING')
                ? 'Finding an available rider'
                : riderAssigned
                  ? 'Rider location unavailable'
                  : 'Waiting for rider assignment'}
      </span>}
    </div>
  )
}
