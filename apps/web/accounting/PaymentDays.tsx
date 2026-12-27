export function PaymentDays({ onPick }: { onPick: (days: number) => void }) {
  return (
    <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
      {[0, 7, 15, 30].map((days) => (
        <button
          type="button"
          key={days}
          className="cursor-pointer py-1 hover:underline"
          onClick={() => onPick(days)}
        >
          {days ? days + "d" : "Same day"}
        </button>
      ))}
    </div>
  );
}
