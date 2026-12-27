import { SectionProps } from '@/types/SectionProps'
import React from 'react'

const AboutSection = ({className}:SectionProps) => {
  return (
    <section id="architecture" className={className}>
      <div className='grid grid-cols-1 md:grid-cols-2'>
        <div className="min-h-[320px] bg-[url('/assets/about.jpg')] bg-center bg-no-repeat bg-cover"></div>
        <div className="p-8 md:p-16 xl:p-24">
          <h1 className="mb-4">Meet <span className=" text-primary">Tomato Live</span></h1>
          <div className='text-gray-300'>
            <p className='mb-4'>
              Tomato Live coordinates the moment a restaurant marks an order ready through the final doorstep handoff.
              It finds the nearest online rider with enough capacity, sends a time-limited offer, and moves on when that offer expires.
            </p>
            <p>
              Customers can follow verified order status, rider location, and an updated ETA in real time.
              Role-based access and idempotent payment events keep each order tied to one reliable delivery journey.
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}

export default AboutSection