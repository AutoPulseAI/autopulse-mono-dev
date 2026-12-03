import { NextResponse } from 'next/server';
import { authMiddleware } from './app/agency/middleware/auth';
import { subscriptionMiddleware } from './app/agency/middleware/subscription';
import { dealerauthMiddleware } from './app/dealer/middleware/dealerauth';
import { dealersubscriptionMiddleware } from './app/dealer/middleware/dealersubscription';

export async function middleware(request) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith('/api/') && !pathname.startsWith('/api/cron')) {
    return NextResponse.next();
  }

  if (pathname.startsWith('/api/cron') && ['1', 'true', 'yes'].includes(String(process.env.CRM_LIVE_DB || '').toLowerCase())) {
    return NextResponse.json({ message: 'Cron jobs are disabled while running against the live database (CRM_LIVE_DB).' }, { status: 403 });
  }
 
  if (pathname.startsWith('/auth') || pathname.startsWith('/api/auth')) {
    return NextResponse.next();
  }
  console.log(pathname);
  if (pathname.startsWith('/agency')) {
    
    return handleAgencyMiddleware(request);
  }

  if (pathname.startsWith('/admin')) {
    
  }

  if (pathname.startsWith('/dealer')) {
    return handleDealerMiddleware(request);
  }

  if (pathname.startsWith('/admin')) {
  }

  return NextResponse.next();
}

async function handleAgencyMiddleware(request) {
  const { user, response: authRes } = await authMiddleware(request);
    if (authRes) {
      return authRes;                
    }
  
  
 
  const subscriptionResponse = await subscriptionMiddleware(request,user);
  if (subscriptionResponse?.status === 307 || subscriptionResponse?.redirected) {
    
    return subscriptionResponse;
  }

  return NextResponse.next();
}

async function handleDealerMiddleware(request) {

  const { user, response: authRes } = await dealerauthMiddleware(request);
    if (authRes) {
      return authRes;                
    }
  
  
 
  const subscriptionResponse = await dealersubscriptionMiddleware(request,user);
  if (subscriptionResponse?.status === 307 || subscriptionResponse?.redirected) {
    
    return subscriptionResponse;
  }

  return NextResponse.next();
}

async function handleAdminMiddleware(request) {
  const authResponse = await adminAuthMiddleware(request);
  if (authResponse?.redirected) return authResponse;

  const subscriptionResponse = await subscriptionMiddleware(request);
  if (subscriptionResponse?.redirected) return subscriptionResponse;

  return NextResponse.next();
}

export const config = {
  runtime: 'nodejs',
  matcher: [
    "/api/cron/:path*",
    "/api/((?!auth/).*)",
    "/agency",
    "/agency/:path*",
    "/agency/register/:path*",
    "/dealer",
    "/dealer/:path*",
    "/dealer/register/:path*",
  ],
};