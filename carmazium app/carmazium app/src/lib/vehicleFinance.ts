import { useEffect, useState } from 'react';

// These illustrative choices match the existing web and native calculator.
export const FINANCE_MIN_APR = 9;
export const FINANCE_MAX_APR = 49;
export const FINANCE_DEFAULT_APR = 19;

const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
export const formatFinanceMoney = (amount: number): string => gbp.format(amount);

export type VehicleFinanceEstimate = {
  deposit: number;
  monthlyPayment: number;
  totalPayable: number;
};

/** Keep full precision through the calculation; round only the displayed money. */
export function calculateVehicleFinance(
  price: number, depositPercent: number, termMonths: number, aprPercent: number,
): VehicleFinanceEstimate | null {
  if (!Number.isFinite(price) || price <= 0 || !Number.isInteger(termMonths) || termMonths <= 0
    || !Number.isFinite(aprPercent) || aprPercent < 0) return null;
  const rawDeposit = price * depositPercent / 100;
  const deposit = Math.min(Math.max(Number.isFinite(rawDeposit) ? rawDeposit : 0, 0), price * 0.5);
  const principal = price - deposit;
  const monthlyRate = aprPercent / 100 / 12;
  const factor = Math.pow(1 + monthlyRate, termMonths);
  const monthlyPayment = monthlyRate === 0 ? principal / termMonths : (principal * factor * monthlyRate) / (factor - 1);
  const totalPayable = monthlyPayment * termMonths + deposit;
  if (!Number.isFinite(monthlyPayment) || !Number.isFinite(totalPayable)) return null;
  return { deposit, monthlyPayment, totalPayable };
}

export function useVehicleFinance(listingId: string, price: number) {
  const [depositPct, setDepositPct] = useState(10);
  const [termMonths, setTermMonths] = useState(48);
  const [aprPct, setAprPct] = useState(FINANCE_DEFAULT_APR);
  useEffect(() => { setDepositPct(10); }, [listingId, price]);
  return {
    depositPct, setDepositPct, termMonths, setTermMonths, aprPct, setAprPct,
    estimate: calculateVehicleFinance(price, depositPct, termMonths, aprPct),
  };
}
