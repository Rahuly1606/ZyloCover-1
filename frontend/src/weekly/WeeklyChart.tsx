import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartFrame } from '../ui';
import { asInr, type Backtest } from './contracts';

export default function WeeklyChart({
  months,
}: {
  months: Backtest['months'];
}) {
  return (
    <ChartFrame
      title="Monthly simulated benefits and premiums"
      description="Amounts in rupees. A data table follows the chart."
    >
      <ResponsiveContainer
        width="100%"
        height={280}
        minWidth={0}
        initialDimension={{ width: 640, height: 280 }}
      >
        <BarChart
          data={months}
          margin={{ top: 12, right: 8, left: 9, bottom: 10 }}
        >
          <CartesianGrid vertical={false} stroke="#c9d8dc" />
          <XAxis dataKey="month" tick={{ fontSize: 11 }} minTickGap={22} />
          <YAxis tickFormatter={asInr} tick={{ fontSize: 11 }} width={66} />
          <Tooltip
            formatter={(value) =>
              typeof value === 'number' ? asInr(value) : value
            }
          />
          <Legend />
          <Bar
            dataKey="paidPaise"
            name="Simulated benefits"
            fill="#08776d"
            isAnimationActive={false}
            radius={[2, 2, 0, 0]}
          />
          <Bar
            dataKey="premiumPaise"
            name="Simulated premiums"
            fill="#274760"
            isAnimationActive={false}
            radius={[2, 2, 0, 0]}
          />
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}
