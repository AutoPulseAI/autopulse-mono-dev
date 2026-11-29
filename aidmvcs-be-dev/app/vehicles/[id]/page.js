import dbConnect from '@lib/mongodb';
import Vehicle from '@models/Vehicle';
import { vehicleFacts } from '@lib/vehicleFacts';

// A car's own page at https://inventory.autopulse.ai/vehicles/<id> (30 Nov 2026: Betsy's AutoPulse Motors inventory
// links every car to this address, and the dealer has no website of its own). The car is found by that exact link,
// so a stock number that repeats at another dealer never shows the other store's car. Sold / removed cars are not shown.
export const dynamic = 'force-dynamic';

const BASE = 'https://inventory.autopulse.ai/vehicles/';

async function findCar(id) {
  const clean = String(id || '').trim();
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(clean)) return null;
  await dbConnect();
  return Vehicle.findOne({ inventoryUrl: `${BASE}${clean}`, removedAt: null }).lean();
}

export async function generateMetadata({ params }) {
  const { id } = await params;
  const car = await findCar(id);
  if (!car) return { title: 'Vehicle not available' };
  const { title, photos } = vehicleFacts(car);
  return { title: car.title || title, openGraph: { title: car.title || title, images: photos.slice(0, 1) } };
}

export default async function VehiclePage({ params }) {
  const { id } = await params;
  const car = await findCar(id);
  if (!car) {
    return (
      <main className="container py-5 text-center">
        <h1 className="h4">This vehicle is no longer available.</h1>
      </main>
    );
  }
  const { title, photos, facts } = vehicleFacts(car);
  const shown = facts.filter((f) => f.key !== 'link');
  const price = shown.find((f) => f.key === 'price');
  const list = Number(car.instoreprice);
  const sale = Number(car.internetreduced);
  return (
    <main className="container py-4" style={{ maxWidth: 960 }}>
      {car.dealername && <div className="text-muted small mb-1">{car.dealername}</div>}
      <h1 className="h3 mb-1">{car.title || title}</h1>
      <div className="mb-3">
        {car.condition && <span className="badge bg-secondary me-2">{car.condition}</span>}
        {price && <span className="h4 fw-bold align-middle">{price.value}</span>}
        {list > 0 && sale > 0 && list > sale && (
          <span className="text-muted ms-2 align-middle"><s>${Math.round(list).toLocaleString('en-US')}</s></span>
        )}
      </div>
      {photos.map((src) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={src} src={src} alt={car.title || title} className="img-fluid rounded mb-3 w-100" />
      ))}
      <table className="table table-sm">
        <tbody>
          {car.body && <tr><th style={{ width: 180 }}>Body</th><td>{car.body}</td></tr>}
          {shown.filter((f) => f.key !== 'price').map((f) => (
            <tr key={f.key}><th style={{ width: 180 }}>{f.label}</th><td>{f.value}</td></tr>
          ))}
        </tbody>
      </table>
      {car.comments && <p>{car.comments}</p>}
    </main>
  );
}
