import { SectionProps } from '@/types/SectionProps'

const BusinessInfo = ({className}:SectionProps) => {
  return (
    <section className={className}>
      <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-white/10 ${className || ''}`}>
        <div className="bg-dark px-6 py-8 text-center">
          <p className="text-3xl font-semibold text-primary">50,000</p>
          <p className="mt-2 text-gray-300">daily orders challenge target</p>
        </div>
        <div className="bg-dark px-6 py-8 text-center">
          <p className="text-3xl font-semibold text-primary">5 sec</p>
          <p className="mt-2 text-gray-300">rider ping interval</p>
        </div>
        <div className="bg-dark px-6 py-8 text-center">
          <p className="text-3xl font-semibold text-primary">30 sec</p>
          <p className="mt-2 text-gray-300">to accept a delivery offer</p>
        </div>
        <div className="bg-dark px-6 py-8 text-center">
          <p className="text-3xl font-semibold text-primary">Live</p>
          <p className="mt-2 text-gray-300">status, location, and ETA</p>
        </div>
      </div>
    </section>
  )
}

export default BusinessInfo