"use client";
import { Offcanvas, Row, Col, Tab, Tabs } from 'react-bootstrap';
import PhotoSlider from './PhotoSlider';
import { specRows, vehicleSpec } from '@lib/vehicleSpec';
import { vehicleFacts } from '@lib/vehicleFacts';

const listOf = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(v.includes('|') ? '|' : ',') : [])
  .map((x) => String(x).trim()).filter(Boolean);

export default function VehicleDetail({ vehicle, onBack }) {
  const spec = vehicleSpec(vehicle);
  const photos = Array.isArray(vehicle.imagesSecure) && vehicle.imagesSecure.length ? vehicle.imagesSecure : vehicleFacts(vehicle).photos;
  const rows = specRows(spec);
  const options = listOf(vehicle.options);
  const description = [vehicle.descriptionnohtml, vehicle.comments, vehicle.description]
    .find((d) => typeof d === 'string' && d.trim());
  const title = vehicle.title || [spec.year, spec.make, spec.model].filter(Boolean).join(' ') || spec.vin || 'Vehicle';
  return (
    <Offcanvas show placement="end" onHide={onBack}>
      <Offcanvas.Header closeButton className="border-bottom py-2">
        <div>
          <Offcanvas.Title>{title}</Offcanvas.Title>
          {spec.stock && <p className='mb-0'><small>Stock # {spec.stock}</small></p>}
        </div>
      </Offcanvas.Header>

      <Offcanvas.Body className="p-0">
        {photos.length > 0 && <PhotoSlider photourls={photos} />}

        <div className='vehicle_offcanvas_tab'>
          <Tabs variant="pills" defaultActiveKey="overview" className='px-3 py-2 bg-white'>
            <Tab eventKey="overview" title="Overview">
              <div className="p-3">
                <h3 className="w_card_title">Quick Facts</h3>
                <Row className='g-0'>
                  {rows.map((r) => (
                    <Col xs={6} key={r.key}>
                      <Row className='gx-1'>
                        <Col xs={5}><p><b>{r.label}:</b></p></Col>
                        <Col xs={7}><p style={{ overflowWrap: 'anywhere' }}>{r.value}</p></Col>
                      </Row>
                    </Col>
                  ))}
                </Row>
                {description && (
                  <>
                    <hr className='mt-0' />
                    <h3 className="w_card_title">Description</h3>
                    <p style={{ whiteSpace: 'pre-line' }}>{description.trim()}</p>
                  </>
                )}
              </div>
            </Tab>

            <Tab eventKey="features" title="Features">
              <div className="p-3">
                <h3 className="w_card_title">Features & Options</h3>
                {options.length ? options.map((option, j) => (
                  <p key={j} className='d-flex align-items-baseline'>
                    <i className="fa-regular fa-circle-dot me-2 text-custom"></i>{option}
                  </p>
                )) : <p className="text-muted">The inventory feed sent no options for this car.</p>}
              </div>
            </Tab>

            <Tab eventKey="location" title="Location">
              <div className="p-3">
                <h3 className="w_card_title">Dealer Information</h3>
                <Row className='g-0'>
                  <Col xs={12}>
                    <Row className='gx-1'>
                      <Col xs={2}><p><b>Address:</b></p></Col>
                      <Col xs={10}><p>{[vehicle.dealerstreetaddress, vehicle.dealercity, [vehicle.dealerstate, vehicle.dealerzip].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'Not in the feed'}</p></Col>
                    </Row>
                  </Col>
                  <Col xs={12}>
                    <Row className='gx-1'>
                      <Col xs={2}><p><b>Phone:</b></p></Col>
                      <Col xs={10}><p>{vehicle.dealerphone || 'Not in the feed'}</p></Col>
                    </Row>
                  </Col>
                </Row>
              </div>
            </Tab>
          </Tabs>
        </div>
      </Offcanvas.Body>
    </Offcanvas>
  );
}
