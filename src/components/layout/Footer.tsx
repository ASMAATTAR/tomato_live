import Link from "next/link"

const Footer = () => {
  return (
    <footer className="bg-gray-950 pt-12">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-10 mb-6 px-8 lg:px-24">
        <div>
          <Link href="/" className='text-primary text-2xl font-josefin'>Tomato Live</Link>
          <p className="mt-5 max-w-xs text-gray-400">
            Switch between customer, restaurant, rider, and operations workflows in the dispatch workspace.
          </p>
        </div>
        
        <div>
          <h4 className="uppercase">The platform</h4>
          <p className="mt-6 text-gray-400">
            Orders move through verified states. Ready deliveries are offered to nearby riders with available capacity.
          </p>
        </div>

        <div>
          <h4 className="uppercase">Explore</h4>
          <div className="mt-6 grid space-y-2 text-gray-400">
            <p><Link className="hover:text-gray-200" href="/">Dispatch workspace</Link></p>
            <p><Link className="hover:text-gray-200" href="/docs">API documentation</Link></p>
            <p><Link className="hover:text-gray-200" href="/openapi.json">OpenAPI specification</Link></p>
          </div>
        </div>

        <div>
          <h4 className="uppercase">Live visibility</h4>
          <p className="mt-6 text-gray-400">
            The rider workspace simulates five-second pings. Customers see order status, rider location, and ETA from the SSE stream.
          </p>
        </div>
      </div>

      <div className="pt-5 border-t border-gray-700 text-center">
      <p className="mt-4 text-gray-400">Copyright &copy; {new Date().getFullYear()} All rights reserved</p>
      </div>
    </footer>
  )
}

export default Footer