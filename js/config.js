/* ------------------------------------------------------------------
   Paramparik Life — store configuration.
   Everything business-specific lives here. Nothing is invented:
   leave a value empty ('' / null / []) and the UI adapts honestly.
------------------------------------------------------------------- */
window.PL_CONFIG = {
  brand: { name: 'Paramparik Life', tagline: 'Live the Healthy Way.' },

  whatsapp: {
    // Business number with country code, digits only. Example: '919876543210'
    // While empty, "Place Order on WhatsApp" shows a setup notice instead of opening WhatsApp.
    number: '',
    // Later: replace the wa.me hand-off with a call to your backend / WhatsApp Business Platform API.
    // PL.orders.submit(order) is the single place to change (see js/app.js).
    apiEndpoint: null
  },

  payment: {
    upi: {
      // Your UPI ID (VPA) that receives the money, e.g. 'paramparik@okhdfcbank'. While empty, choosing
      // "Pay with UPI app" at checkout shows a setup notice instead of opening a payment app.
      vpa: '',
      payeeName: 'Paramparik Life',   // name shown to the customer in their UPI app
      merchantCode: ''                // optional 4-digit MCC, only if your bank/PSP gave you one
    }
  },

  delivery: {
    charge: null,        // number in ₹, or null = "confirmed on WhatsApp"
    freeAbove: 2000,     // subtotal (₹) at/above which delivery is free, or null to disable
    note: 'Delivery charges, if any, are confirmed by Paramparik Life on WhatsApp.'
  },

  // Map pictures on the tracking page, shown only while a delivery is really under way. OpenStreetMap's free service is meant for
  // light use; for a busy shop put the address of a paid map service here. '' = no map picture, only distance and times.
  map: { tiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', credit: '© OpenStreetMap contributors', creditUrl: 'https://www.openstreetmap.org/copyright' },

  contact: { phone: '', email: '', address: '', hours: '' },
  social:  { instagram: '', facebook: '', youtube: '' },

  // Product ids (see data/catalogue.json). Tabs with no products are hidden.
  // You can also add a "Tag" column in the Excel sheet (Bestseller, Popular, New, Recommended).
  collections: { bestsellers: [], popular: [], newArrivals: [], recommended: [] },

  // Policy copy shown in the footer dialogs. Empty = "will be published soon" placeholder.
  policies: { privacy: '', terms: '', delivery: '', refund: '', cancellation: '', shop: '' },

  // Category thumbnails: a photo path, otherwise a line icon is used.
  categoryImages: {
    'cold-pressed-edible-oil': 'assets/products/mustard-oil.jpg',
    'cold-pressed-essential-oil': 'assets/products/almond-oil.jpg',
    'essential-oils': 'assets/products/lavender-oil.jpg',
    'hair-care': 'assets/products/red-onion-hair-oil.jpg',
    'body-skin-care': 'assets/products/massage-oil.jpg'
  },
  categoryIcons: {
    'a2-desi-ghee': 'jar', 'body-skin-care': 'lotus', 'cold-pressed-edible-oil': 'bottle',
    'cold-pressed-essential-oil': 'dropper', 'essential-oils': 'dropper', 'flour': 'sack',
    'grains-pulses-and-cereals': 'wheat', 'hair-care': 'hair', 'natural-sweetener': 'cube'
  },

  // Hero composition uses real product photos (ids from the catalogue)
  heroProducts: [
    'paramparik-life-cold-pressed-flaxseed-oil',
    'paramparik-life-cold-pressed-yellow-mustard-oil',
    'paramparik-life-cold-pressed-coconut-oil'
  ],

  maxQtyPerItem: 20
};
