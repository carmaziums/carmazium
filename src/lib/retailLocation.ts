/** Called from the retail and service search buttons after an explicit user action. */
export function requestSearchLocation(): Promise<GeolocationPosition> {
    return new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(position => {
            const { latitude, longitude } = position.coords
            if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
                !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
                reject(new Error('Invalid location'))
                return
            }
            resolve(position)
        }, reject, { timeout: 8000, maximumAge: 0 })
    })
}
