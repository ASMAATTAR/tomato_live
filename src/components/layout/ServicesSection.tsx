'use client'
import { DietFoodIcon } from '@/icons/DietFoodIcon'
import { PizzaIcon } from '@/icons/PizzaIcon'
import { ScooterIcon } from '@/icons/ScooterIcon'
import { SectionProps } from '@/types/SectionProps'
import { motion } from "framer-motion"

const ServicesSection = ({className}:SectionProps) => {
  return (
    <section id="dispatch" className={`bg-[url('/assets/bg_wallpaper.png')] bg-repeat text-dark ${className}`}>
      <div className='container py-12'>
        <div className="container max-w-4xl text-center mb-10">
          <h1 className="font-semibold mb-4">Built for live delivery operations</h1>
          <p>
            A clear order lifecycle connects restaurants, riders, and customers from payment to delivery.
          </p>
        </div>
        <div className='grid grid-cols-1 md:grid-cols-3 gap-6'>
          <div className='flex flex-col gap-3 text-center p-6'>
            <div className="flex items-center text-center justify-center mb-5">
              <motion.span
                initial={{ rotate: 0 }}
                whileHover={{ rotate: 225, transition: { duration: 1, ease: 'easeInOut' } }}
                className='w-[100px] h-[100px] border border-dark/20 flex justify-center items-center hover:bg-light relative '>
              </motion.span>
              <span className='absolute' ><DietFoodIcon className={'w-16'} /></span>
            </div>

            <h3 className='uppercase mb-4'>Fair dispatch</h3>
            <div>
              Ready orders are offered to the nearest online rider who has capacity. If an offer times out, dispatch moves to the next rider.
            </div>
          </div>
          <div className='flex flex-col gap-3 text-center p-6'>
            <div className="flex items-center text-center justify-center mb-5">
              <motion.span
                initial={{ rotate: 0 }}
                whileHover={{ rotate: 225, transition: { duration: 1, ease: 'easeInOut' } }}
                className='w-[100px] h-[100px] border border-dark/20 flex justify-center items-center hover:bg-light relative'>
              </motion.span>
              <span className='absolute'><ScooterIcon className={'w-16'} /></span>
            </div>
            <h3 className='uppercase mb-4'>Safe handoffs</h3>
            <div>Role-checked status transitions and idempotent payment events protect each order from duplicate or out-of-sequence updates.</div>
          </div>
          <div className='flex flex-col gap-3 text-center p-6'>
            <div className="flex items-center text-center justify-center mb-5">
              <motion.span
                initial={{ rotate: 0 }}
                whileHover={{ rotate: 225, transition: { duration: 1, ease: 'easeInOut' } }}
                className='w-[100px] h-[100px] border border-dark/20 flex justify-center items-center hover:bg-light relative'>
              </motion.span>
              <span className='absolute'><PizzaIcon className={'w-16'} /></span>
            </div>
            <h3 className='uppercase mb-4'>Live tracking</h3>
            <div>
              Five-second rider pings power a live order stream with the rider&apos;s location and a continuously refreshed ETA.
            </div>
          </div>
          <div className="mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ["01", "PLACED", "Waiting for payment"],
              ["02", "ACCEPTED → READY", "Restaurant prepares"],
              ["03", "RIDER OFFER", "Nearest eligible rider"],
              ["04", "PICKED_UP → DELIVERED", "Live location and ETA"],
            ].map(([step, title, description]) => (
              <div key={step} className="rounded-xl border border-dark/15 bg-white/50 p-5">
                <p className="text-sm font-semibold text-dark/50">{step}</p>
                <h3 className="mt-2 text-lg font-semibold">{title}</h3>
                <p className="mt-1 text-sm text-dark/70">{description}</p>
              </div>
            ))}
          </div>
          <p className="mt-6 text-center text-sm text-dark/70">
            Riders receive one offer at a time. Each offer expires after 30 seconds before dispatch moves on.
          </p>
        </div>
      </div>
    </section>
  )
}

export default ServicesSection