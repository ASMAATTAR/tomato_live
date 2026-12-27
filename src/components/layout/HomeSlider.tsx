import { Button, Image, Link } from '@nextui-org/react'
import SlideBackground from './SlideBackground'
import { SectionProps } from '@/types/SectionProps'

const HomeSlider = ({ className }: SectionProps) => {
  return (
    <section className={className}>
      <div data-hs-carousel='{"loadingClasses": "opacity-0", "isAutoPlay": true}' className="relative h-[850px] z-0">
        <div className="hs-carousel relative overflow-hidden w-full h-full">
          <div className="hs-carousel-body w-full absolute top-0 bottom-0 start-0 flex flex-nowrap duration-700 ease-in-out delay-200 opacity-0">

            {/*First Slide*/}
            <SlideBackground bgImage={'/assets/slider_bg_1.jpg'}>
              <div className="w-full flex flex-col justify-center text-center h-full absolute z-10">
                <span className="font-nothingYouCouldDo text-primary text-[40px] mb-4">Tomato Live</span>
                <h1 className="mb-8 text-[40px]">Fast dispatch. <span className='block'>Live delivery tracking.</span></h1>
                <h3 className="mb-16">From ready order to doorstep, follow every handoff with a live rider location and a continuously updated ETA.</h3>
                <p>
                  <Button as={Link} href='/docs' color='primary' radius='none' size='lg' className='py-4 px-6 text-dark'>Explore the API</Button>
                  <Button as={Link} href='/#dispatch' radius='none' size='lg' className='bg-transparent border-2 py-4 px-6 ml-2'>How it works</Button>
                </p>
              </div>
            </SlideBackground>

            {/*Second Slide*/}
            <SlideBackground bgImage={'/assets/slider_bg_2.jpg'}>
              <div className="w-full flex flex-row gap-6 justify-center items-center h-full absolute z-10">
                <div className='w-1/4'>
                  <Image src="/assets/slider_pizza_1.png" alt=""/>
                </div>
                <div className='max-w-xl ml-6'>
                  <span className="font-nothingYouCouldDo text-primary text-[40px] mb-4">Smart dispatch</span>
                  <h1 className="mb-8 text-[40px]">The nearest free rider</h1>
                  <h3 className="mb-16">When an order is ready, Tomato Live offers it to the closest online rider with available carrying capacity.</h3>
                  <p>
                    <Button as={Link} href='/docs' color='primary' radius='none' size='lg' className='py-4 px-6 text-dark'>Read API docs</Button>
                    <Button as={Link} href='/#dispatch' radius='none' size='lg' className='bg-transparent border-2 py-4 px-6 ml-2'>See the workflow</Button>
                  </p>
                </div>
              </div>
            </SlideBackground>

            {/*Third Slide*/}
            <SlideBackground bgImage={'/assets/slider_bg_2.jpg'}>
              <div className="w-full flex flex-row gap-6 justify-center items-center h-full absolute z-10">
                <div className='max-w-xl text-end mr-6'>
                  <span className="font-nothingYouCouldDo text-primary text-[40px] mb-4">Every handoff, visible</span>
                  <h1 className="mb-8 text-[40px]">Track the trip live</h1>
                  <h3 className="mb-16">Customers receive real order status, rider location, and an ETA that updates as the rider moves.</h3>
                  <p>
                    <Button as={Link} href='/docs' color='primary' radius='none' size='lg' className='py-4 px-6 text-dark'>View tracking API</Button>
                    <Button as={Link} href='/about' radius='none' size='lg' className='bg-transparent border-2 py-4 px-6 ml-2'>About Tomato Live</Button>
                  </p>
                </div>
                <div className='w-1/4'>
                  <Image src="/assets/slider_pizza_2.png" alt=""/>
                </div>
              </div>
            </SlideBackground>
          </div>
        </div>

        {/*Indicator buttons*/}
        <div className="hs-carousel-pagination flex justify-center absolute bottom-3 start-0 end-0 space-x-3">
          <span className="hs-carousel-active:bg-white hs-carousel-active:border-none w-[18px] h-[18px] border-2 border-gray-400 rounded-full cursor-pointer flex items-center justify-center">
            <span className="hs-carousel-active:bg-white hs-carousel-active:border-gray-500 w-3 h-3 border border-gray-400 rounded-full cursor-pointer "></span>
          </span>
          <span className="hs-carousel-active:bg-white hs-carousel-active:border-none w-[18px] h-[18px] border-2 border-gray-400 rounded-full cursor-pointer flex items-center justify-center">
            <span className="hs-carousel-active:bg-white hs-carousel-active:border-gray-500 w-3 h-3 border border-gray-400 rounded-full cursor-pointer "></span>
          </span>
          <span className="hs-carousel-active:bg-white hs-carousel-active:border-none w-[18px] h-[18px] border-2 border-gray-400 rounded-full cursor-pointer flex items-center justify-center">
            <span className="hs-carousel-active:bg-white hs-carousel-active:border-gray-500 w-3 h-3 border border-gray-400 rounded-full cursor-pointer "></span>
          </span>
        </div>
      </div>
    </section>
  )
}

export default HomeSlider