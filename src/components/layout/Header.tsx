'use client'
import { Button, Navbar, NavbarBrand, NavbarContent, NavbarItem } from '@nextui-org/react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

const Header = () => {
  const pathname = usePathname();

  return (
    <Navbar className='font-semibold bg-dark py-3' classNames={{ item: 'data-[active=true]:text-primary' }}>
      <NavbarBrand>
        <Link href="/" className='flex items-center gap-2 text-primary text-2xl font-josefin'>
          <Image
            src="/Tomato Delivery Scooter Logo.png"
            alt=""
            width={44}
            height={44}
            priority
            className="h-10 w-10 rounded-md bg-white object-contain"
          />
          <span>Tomato Live</span>
        </Link>
      </NavbarBrand>
      <NavbarContent className="gap-3 sm:gap-6" justify="center">
        <NavbarItem isActive={pathname === '/'}>
          <Link href="/" aria-current="page" className='hover:text-primary'>Workspace</Link>
        </NavbarItem>
      </NavbarContent>
      <NavbarContent justify="end">
        <Button as={Link} href="/docs" color="primary" className="font-semibold text-dark">
          Try the API
        </Button>
      </NavbarContent>
    </Navbar>
  )
}

export default Header