package to.wim.timetracker.data.repository

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import to.wim.timetracker.data.api.EntryState
import to.wim.timetracker.data.api.SentOnce
import to.wim.timetracker.data.models.PropertyMap
import java.io.IOException
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId

class EntryWriterTest {
    private class Page(var start: String, var end: String? = null, var status: String = "Running")

    /** Notion with a few entries. [gate] holds every read back until it is completed. */
    private class FakeNotion(val pages: Map<String, Page>) : EntryPages {
        var readFails = false
        var writeFails = false
        var gate: CompletableDeferred<Unit>? = null
        var writes = 0

        override suspend fun state(pageId: String, propertyMap: PropertyMap): EntryState {
            val page = pages.getValue(pageId)
            val now = EntryState(page.start, page.end, page.status)
            gate?.await()
            if (readFails) throw IOException("offline")
            return now
        }

        override suspend fun update(pageId: String, properties: Map<String, Any?>) {
            yield()
            if (writeFails) throw IOException("offline")
            writes += 1
            val date = (properties.getValue("Date") as Map<*, *>)["date"] as Map<*, *>
            pages.getValue(pageId).start = date["start"] as String
            pages.getValue(pageId).end = date["end"] as String?
        }

        override suspend fun stop(pageId: String, startISO: String, endISO: String, propertyMap: PropertyMap) {
            yield()
            if (writeFails) throw IOException("offline")
            writes += 1
            pages.getValue(pageId).apply { start = startISO; end = endISO; status = "Done" }
        }
    }

    private val map = PropertyMap(timeEntryDateProp = "Date", timeEntryStatusProp = "Status", timeEntryStatusRunning = "Running", timeEntryStatusDone = "Done")
    private val nine = "2026-12-22T09:00:00+01:00"
    private val eight = "2026-12-22T08:00:00+01:00"
    private val ten = "2026-12-22T10:00:00+01:00"
    private val eleven = "2026-12-22T11:00:00+01:00"

    private fun ms(iso: String) = OffsetDateTime.parse(iso).toInstant().toEpochMilli()
    private fun entry(id: String = "a", start: String = nine) = EntryToWrite(id, map, start)

    @Test
    fun `a stop right after a start edit keeps both the new start and the end`() = runBlocking {
        val notion = FakeNotion(mapOf("a" to Page(nine)))
        val writer = EntryWriter(notion)
        val moved = async(start = CoroutineStart.UNDISPATCHED) { writer.moveStart(entry(), eight) }
        val stopped = async(start = CoroutineStart.UNDISPATCHED) { writer.stop(entry(), ms(ten)) }
        assertEquals(EntryResult.Done, moved.await())
        assertEquals(EntryResult.Done, stopped.await())
        val page = notion.pages.getValue("a")
        assertEquals(listOf(ms(eight), ms(ten)), listOf(ms(page.start), ms(page.end!!)))
        assertEquals("Done", page.status)
    }

    @Test
    fun `a start edit that waited for a stop does not take the end away`() = runBlocking {
        val notion = FakeNotion(mapOf("a" to Page(nine)))
        val writer = EntryWriter(notion)
        val stopped = async(start = CoroutineStart.UNDISPATCHED) { writer.stop(entry(), ms(ten)) }
        val moved = async(start = CoroutineStart.UNDISPATCHED) { writer.moveStart(entry(), eight) }
        assertEquals(EntryResult.Done, stopped.await())
        assertFalse(moved.await() is EntryResult.Done)
        assertEquals(ms(ten), ms(notion.pages.getValue("a").end!!))
    }

    @Test
    fun `an entry that can't be read is not written`() = runBlocking {
        val notion = FakeNotion(mapOf("a" to Page(nine, end = ten, status = "Done"))).apply { readFails = true }
        val writer = EntryWriter(notion)
        assertTrue(writer.stop(entry(), ms(eleven)) is EntryResult.Failed)
        assertTrue(writer.moveStart(entry(), eight) is EntryResult.Failed)
        assertEquals(0, notion.writes)
        assertEquals(ten, notion.pages.getValue("a").end)
    }

    @Test
    fun `an entry stopped on another device keeps that end`() = runBlocking {
        val notion = FakeNotion(mapOf("a" to Page(nine, end = ten, status = "Done")))
        val writer = EntryWriter(notion)
        assertEquals(EntryResult.StoppedElsewhere, writer.stop(entry(), ms(eleven)))
        assertEquals(EntryResult.StoppedElsewhere, writer.moveStart(entry(), eight))
        assertNull(writer.unsavedStart("a"))
        assertEquals(0, notion.writes)
    }

    @Test
    fun `a start that was not saved yet is used by the stop, also after another timer was shown`() = runBlocking {
        val notion = FakeNotion(mapOf("a" to Page(nine), "b" to Page(nine))).apply { writeFails = true }
        val writer = EntryWriter(notion)
        assertTrue(writer.moveStart(entry(), eight) is EntryResult.Failed)
        assertEquals(eight, writer.unsavedStart("a"))
        notion.writeFails = false
        writer.stop(entry("b"), ms(ten))
        assertEquals(EntryResult.Done, writer.stop(entry(), ms(ten)))
        assertEquals(ms(eight), ms(notion.pages.getValue("a").start))
        assertEquals(ms(nine), ms(notion.pages.getValue("b").start))
        assertNull(writer.unsavedStart("a"))
    }

    @Test
    fun `a start changed on another device is the one a stop writes`() = runBlocking {
        val notion = FakeNotion(mapOf("a" to Page(eight)))
        assertEquals(EntryResult.Done, EntryWriter(notion).stop(entry(start = nine), ms(ten)))
        assertEquals(ms(eight), ms(notion.pages.getValue("a").start))
    }

    @Test
    fun `an end picked before the start is refused`() = runBlocking {
        val notion = FakeNotion(mapOf("a" to Page(ten)))
        assertEquals(EntryResult.EndBeforeStart, EntryWriter(notion).stop(entry(start = eight), ms(eleven), pickedEndMs = ms(nine)))
        assertEquals(0, notion.writes)
    }

    @Test
    fun `a stop is finished when the screen that asked for it is gone`() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        val notion = FakeNotion(mapOf("a" to Page(nine))).also { it.gate = gate }
        val writer = EntryWriter(notion)
        val screen = launch(start = CoroutineStart.UNDISPATCHED) { writer.stop(entry(), ms(ten)) }
        val closing = launch(start = CoroutineStart.UNDISPATCHED) { screen.cancelAndJoin() }
        gate.complete(Unit)
        closing.join()
        assertEquals("Done", notion.pages.getValue("a").status)
    }

    @Test
    fun `a date without a time starts at midnight here`() = runBlocking {
        val notion = FakeNotion(mapOf("a" to Page("2026-12-22")))
        assertEquals(EntryResult.Done, EntryWriter(notion).stop(entry(start = "2026-12-22"), ms(ten)))
        val midnight = LocalDate.of(2026, 12, 22).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
        assertEquals(midnight, ms(notion.pages.getValue("a").start))
    }

    @Test
    fun `creating an entry is not sent again by the HTTP library`() {
        val body = "{}".toRequestBody()
        assertFalse(body.isOneShot())
        assertTrue(SentOnce(body).isOneShot())
        assertEquals(2, SentOnce(body).contentLength())
    }
}
