import { formatInr } from '@/lib/currency'

interface OrderSummaryProps {
  orderId?: string;
  subtotal: number,
  deviveryFee: number,
  discount: number,
  paid: boolean
}

const OrderSummary = ({ orderId, subtotal, deviveryFee, discount, paid }: OrderSummaryProps) => {
  const total = subtotal + deviveryFee + discount;
  return (
    <>
      <div className='grid grid-cols-8 pt-2'>
        <div className='pl-4 col-span-7 flex justify-between font-semibold'>
          <span>Subtotal</span>
          <span>{formatInr(subtotal)}</span>
        </div>
      </div>
      <div className='grid grid-cols-8 pt-1'>
        <div className='pl-4 col-span-7 flex justify-between text-gray-400'>
          <span>Delivery fee</span>
          <span>{formatInr(deviveryFee)}</span>
        </div>
      </div>
      <div className='grid grid-cols-8 pt-1 pb-2 border-b border-dashed'>
        <div className='pl-4 col-span-7 flex justify-between text-gray-400'>
          <span>Discount</span>
          <span>-{formatInr(discount)}</span>
        </div>
      </div>
      <div className='grid grid-cols-8 pt-2'>
        <div className='pl-4 col-span-7 flex justify-between font-semibold'>
          <span>Total</span>
          <span>{formatInr(total)}</span>
        </div>
      </div>
      {orderId &&
        <div className='grid grid-cols-8 pt-1'>
          <div className='pl-4 col-span-7 flex justify-between font-semibold'>
            <span>Amount Paid</span>
            <span>{formatInr(paid ? total : 0)}</span>
          </div>
        </div>
      }
    </>
  )
}

export default OrderSummary