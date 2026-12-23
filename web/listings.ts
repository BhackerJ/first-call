// The listings on the preview page. All invented; each is answered by one scripted landlord
// in src/scenarios.ts. Phone numbers are in the 555-01xx range reserved for fiction, and the
// map points are neighborhood centers, not addresses.
export type Listing = { id: string; scenario: string; address: string; beds: string; price: number; hood: string; phone: string; lat: number; lng: number };

export const LISTINGS: Listing[] = [
  { id: "L2", scenario: "guarantor-required", address: "88 Alder Avenue", beds: "1 BR", price: 2750, hood: "inner richmond", phone: "4155550142", lat: 37.7801, lng: -122.4644 },
  { id: "L1", scenario: "easy-yes", address: "412 Fern Street", beds: "Studio", price: 2400, hood: "hayes valley", phone: "4155550141", lat: 37.7759, lng: -122.4245 },
  { id: "L3", scenario: "vague-credit-check", address: "5 Juniper Court", beds: "1 BR", price: 2650, hood: "inner sunset", phone: "4155550143", lat: 37.7626, lng: -122.4686 },
  { id: "L12", scenario: "asks-renter-question", address: "8 Aspen Terrace", beds: "1 BR", price: 2800, hood: "noe valley", phone: "4155550144", lat: 37.7502, lng: -122.4337 },
  { id: "L8", scenario: "wants-human-at-start", address: "300 Willow Way", beds: "Studio", price: 2300, hood: "nopa", phone: "4155550145", lat: 37.7749, lng: -122.4416 },
  { id: "L6", scenario: "voicemail", address: "9 Maple Walk", beds: "1 BR", price: 2700, hood: "mission", phone: "4155550146", lat: 37.7599, lng: -122.4148 },
];
