import { URI_SRC } from '@/config.js'

/**
 * 构造百度地图 URI（路线规划）
 * 官方文档: https://lbsyun.baidu.com/index.php?title=webapi/uri/api-direction
 * origin/destination 格式: name:地点名|latlng:纬度,经度（URI API 是纬度在前，与静态图的经度在前不同）
 */
function buildDirectionUri(poi, mode = 'driving', origin = null) {
	const dest = `name:${encodeURIComponent(poi.name)}|latlng:${poi.lat},${poi.lng}`
	const org = origin && origin.name
		? `origin=name:${encodeURIComponent(origin.name)}|latlng:${origin.lat},${origin.lng}&`
		: ''
	return {
		// scheme: 直接唤起百度地图 App
		scheme: `baidumap://map/direction?${org}destination=${dest}&mode=${mode}&coord_type=bd09ll&src=${URI_SRC}`,
		// web: 兜底，打开百度地图 H5（页内也可唤起 App）
		web: `https://api.map.baidu.com/direction?${org}destination=${dest}&mode=${mode}&coord_type=bd09ll&output=html&src=${URI_SRC}`
	}
}

/**
 * 点击地图卡片 -> 跳转百度地图 App 导航
 * @param {Object} poi { name, address, lng, lat } 目的地（BD09ll）
 * @param {String} mode driving|transit|walking|ride
 * @param {Object|null} origin { name, lng, lat } 出发地（BD09ll）；不传则百度默认从当前位置出发
 */
export function openBaiduMap(poi, mode = 'driving', origin = null) {
	const { scheme, web } = buildDirectionUri(poi, mode, origin)

	// #ifdef APP-PLUS
	// App 端：直接尝试 scheme 唤起；唤起失败（未安装/系统限制）则打开 H5 兜底页
	// 注：不用 isApplicationExist 预判，因为 Android 11+ 包可见性会误报未安装，
	//     而 openURL 的隐式拉起本身不受 queries 限制，失败回调再兜底更可靠
	try {
		plus.runtime.openURL(scheme, () => {
			uni.showToast({ title: '未检测到百度地图，正在打开网页版', icon: 'none' })
			plus.runtime.openURL(web)
		})
	} catch (e) {
		plus.runtime.openURL(web)
	}
	// #endif

	// #ifdef H5
	// H5 端：先尝试 scheme 唤起，2.5s 后页面仍可见则说明唤起失败，跳 H5 兜底
	try {
		const iframe = document.createElement('iframe')
		iframe.style.display = 'none'
		iframe.src = scheme
		document.body.appendChild(iframe)
		setTimeout(() => document.body.removeChild(iframe), 3000)
		const start = Date.now()
		setTimeout(() => {
			if (!document.hidden && Date.now() - start < 3200) {
				window.location.href = web
			}
		}, 2500)
	} catch (e) {
		window.location.href = web
	}
	// #endif

	// #ifdef MP-WEIXIN || MP-ALIPAY
	// 小程序端无法唤起第三方 App，降级为打开内置位置页（腾讯/高德）
	uni.openLocation({
		latitude: poi.lat,
		longitude: poi.lng,
		name: poi.name,
		address: poi.address
	})
	// #endif
}
